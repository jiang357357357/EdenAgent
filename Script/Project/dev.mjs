import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createRequire } from 'node:module'
import { launchNode, realmEnvironment, resolveDevelopmentRealmRoot, stopChild, waitForHealth, waitForWeb } from './runtime_children.mjs'
import { assertDevelopmentPortAvailable, developmentServiceEnv, resolveDevelopmentRealm } from './development-realm.mjs'
import workspaceIdentity from '../../frontend/desktop/src/processes/workspace-identity.cjs'
import { buildServer } from './build_server.mjs'
import { developmentBusinessOrigin } from './monconfig.mjs'
import shutdownChild from '../../frontend/desktop/src/processes/stop-server-child.cjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const identity = workspaceIdentity.workspaceIdentity(root)
const serverEnv = { ...process.env, ...(identity.monWorkspaceRoot ? { MON_WORKSPACE_ROOT: identity.monWorkspaceRoot } : {}) }
const require = createRequire(import.meta.url)
const dataRoots = {
  mon: resolveDevelopmentRealmRoot(root, 'mon', process.env.EDEN_AGENT_MON_DATA_ROOT),
  local: resolveDevelopmentRealmRoot(root, 'local', process.env.EDEN_AGENT_LOCAL_DATA_ROOT),
}
const children = new Set()
const ports = { mon: Number(process.env.EDEN_AGENT_MON_PORT ?? 40092), local: Number(process.env.EDEN_AGENT_LOCAL_PORT ?? 40093) }
const webPort = Number(process.env.EDEN_AGENT_WEB_PORT ?? 40091)
let stopping = false
async function drain() {
  const owned = [...children]
  children.clear()
  await Promise.all(owned.map(child => child.pid && child.connected
    ? shutdownChild.stopServerChild(child, 12000) : stopChild(child)))
}
async function shutdown(code) {
  if (stopping) return
  stopping = true
  try { await drain() } catch (error) { console.error(error); code = 1 }
  process.exitCode = code
  if (process.connected) process.disconnect()
}
function start(label, args, env, options) {
  if (stopping) throw new Error('开发环境正在关闭')
  const child = launchNode(root, args, env, options)
  children.add(child)
  let restart = false
  if (options?.desktop) child.on('message', message => {
    if (message?.type === 'eden.desktop.restart') restart = true
  })
  child.once('error', error => {
    if (!children.has(child)) return
    process.stderr.write(`[dev] ${label} 启动失败：${error.message}\n`)
    void shutdown(1)
  })
  child.once('exit', (code, signal) => {
    if (!children.delete(child) || stopping) return
    if (restart && code === 0) {
      process.stdout.write('[dev] 托盘请求重新编译并启动 Agent\n')
      void drain().then(boot).catch(failed)
      return
    }
    process.stderr.write(`[dev] ${label} 已退出（code=${code}, signal=${signal ?? 'none'}），正在关闭本次启动的服务\n`)
    void shutdown(code ?? 1)
  })
  return child
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void shutdown(0) })
process.on('message', message => { if (message === 'shutdown') void shutdown(0) })
async function boot() {
  if (stopping) return
  const started = performance.now()
  const mark = (phase, from = started) => {
    const now = performance.now()
    console.log(`[dev:timing] ${phase} durationMs=${Math.round(now-from)} elapsedMs=${Math.round(now-started)}`)
  }
  const tokens = {}
  if (new Set([ports.mon, ports.local, webPort]).size !== 3) throw new Error('两个世界和 Web 必须使用不同端口')
  await assertDevelopmentPortAvailable(webPort, 'Web')
  const realms = await Promise.all(['mon', 'local'].map(origin => resolveDevelopmentRealm({
    origin, port: ports[origin], dataRoot: dataRoots[origin], workspaceId: identity.workspaceId,
    ...(process.env[`EDEN_AGENT_${origin.toUpperCase()}_TOKEN_FILE`]?.trim()
      ? { tokenFile: path.resolve(root, process.env[`EDEN_AGENT_${origin.toUpperCase()}_TOKEN_FILE`].trim()) } : {}),
  })))
  for (const realm of realms) tokens[realm.origin] = realm.token
  if (stopping) return
  const launchEnv = { ...serverEnv }
  if (identity.monWorkspaceRoot) {
    const source = developmentBusinessOrigin(serverEnv, identity.monWorkspaceRoot, dataRoots.mon)
    launchEnv.MON_CORE_BASE_URL = launchEnv.MONCORE_CORE_BASE_URL = source
  }
  if (realms.some(realm => realm.origin === 'mon' && realm.owned)) {
    Object.assign(launchEnv, await developmentServiceEnv(launchEnv, dataRoots.mon))
  }
  if (stopping) return
  const clientEnv = {
    ...launchEnv, EDEN_AGENT_EXTERNAL_ORIGINS: 'mon,local', EDEN_AGENT_SERVER_MODE: '',
    VITE_EDEN_AGENT_WORKSPACE_ID: identity.workspaceId,
    EDEN_AGENT_MON_PORT: String(ports.mon), EDEN_AGENT_LOCAL_PORT: String(ports.local),
    EDEN_AGENT_MON_CAPABILITY_TOKEN: tokens.mon, EDEN_AGENT_LOCAL_CAPABILITY_TOKEN: tokens.local,
    EDEN_AGENT_MON_DATA_ROOT: dataRoots.mon, EDEN_AGENT_LOCAL_DATA_ROOT: dataRoots.local,
    EDEN_AGENT_MON_TOKEN_FILE: realms.find(realm => realm.origin === 'mon').tokenFile,
    EDEN_AGENT_LOCAL_TOKEN_FILE: realms.find(realm => realm.origin === 'local').tokenFile,
    VITE_EDEN_AGENT_MON_BASE_URL: `http://127.0.0.1:${ports.mon}`,
    VITE_EDEN_AGENT_LOCAL_BASE_URL: `http://127.0.0.1:${ports.local}`,
    VITE_EDEN_AGENT_MON_CAPABILITY_TOKEN: tokens.mon, VITE_EDEN_AGENT_LOCAL_CAPABILITY_TOKEN: tokens.local,
  }
  const vite = path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js')
  const web = start('Web', [vite, 'frontend/web', '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], clientEnv)
  // Vite can prepare the renderer while the independent server bundle is built.
  async function startRealms() {
    const buildStart = performance.now()
    await buildServer(root)
    mark('build', buildStart)
    if (stopping) return
    const checks = []
    for (const realm of realms) {
      const { origin, port } = realm
      if (!realm.owned) {
        process.stdout.write(`[dev] 复用本工作区 ${origin} Agent（端口 ${port}），由原启动器持有；退出开发端不会停止它\n`)
        continue
      }
      const spawnStart = performance.now()
      const child = start(`${origin} Agent`, ['dist/server/main.mjs'], {
        ...realmEnvironment(launchEnv, origin, tokens[origin], port), EDEN_AGENT_DATA_ROOT: dataRoots[origin],
        EDEN_AGENT_SPAWN_MS: String(Date.now()),
      }, { ipc: true })
      child.on('message', message => {
        if (message?.type === 'eden-agent.ready' && message.origin === origin) mark(origin+'-ready',spawnStart)
      })
      checks.push(waitForHealth(port, origin, child, { workspaceId: identity.workspaceId }))
    }
    await Promise.all(checks)
  }
  await Promise.all([startRealms(), waitForWeb(webPort, web).then(() => mark('web-ready'))])
  if (stopping) return
  if (!process.argv.includes('--web-only')) {
    const desktopEnv = { ...clientEnv, EDEN_AGENT_WEB_URL: `http://127.0.0.1:${webPort}` }
    delete desktopEnv.ELECTRON_RUN_AS_NODE
    desktopEnv.EDEN_AGENT_DEV_LAUNCHER_PID = String(process.pid)
    desktopEnv.EDEN_AGENT_DEV_START_MS = String(performance.timeOrigin + started)
    mark('desktop-launch')
    start('Desktop', ['frontend/desktop/Script/launch-electron.cjs', 'frontend/desktop'], desktopEnv, { ipc: true, desktop: true })
  }
  process.stdout.write('TS runtime development started. Business migration remains in progress.\n')
}
async function failed(error) {
  if (stopping) return
  process.stderr.write(`Development startup failed: ${error.message}\n`)
  await shutdown(1)
}
await boot().catch(failed)
