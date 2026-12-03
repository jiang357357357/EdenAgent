import * as fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

function unitText(value) {
  if (/[\x00-\x1f]/.test(value)) throw new Error('Invalid service path')
  return value.replaceAll('%', '%%')
}
function quote(value, command = true) {
  const escaped = unitText(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"')
  return '"' + (command ? escaped.replaceAll('$', () => '$$') : escaped) + '"'
}
function runtimeDirectory(uid) { return `/run/user/${uid}` }
async function isDirectory(filename) { return fs.stat(filename).then(value => value.isDirectory(), () => false) }

export async function monpmEnvironment() {
  const uid = process.getuid()
  const home = os.userInfo().homedir
  const runtime = runtimeDirectory(uid)
  return { ...process.env, HOME: home, XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_RUNTIME_DIR: uid !== 0 && await isDirectory(runtime) ? runtime : '' }
}
export async function stopMonpmDaemon(monpm, config, command, env) {
  try { await command(monpm, ['daemon', 'shutdown', '-config', config], env) }
  catch (error) {
    // Fresh installs have no IPC socket; a stale socket can also refer to an already stopped daemon.
    if (!/^dial unix [^\r\n]+: connect: (no such file or directory|connection refused)\s*$/.test(String(error?.stderr ?? ''))) throw error
  }
}

function socketDirectory(env) {
  return env.XDG_RUNTIME_DIR ? path.join(env.XDG_RUNTIME_DIR, 'monpm') : path.join(env.XDG_CACHE_HOME, 'monpm', 'run')
}
export async function stopDeploymentDaemon(monpm, config, command, env) {
  const legacy = { ...process.env, HOME: process.env.HOME || env.HOME,
    XDG_CACHE_HOME: process.env.XDG_CACHE_HOME || path.join(process.env.HOME || env.HOME, '.cache') }
  const candidates = [env, legacy, { ...env, XDG_RUNTIME_DIR: runtimeDirectory(process.getuid()) },
    { ...env, XDG_RUNTIME_DIR: '' }]
  const checked = new Set()
  for (const candidate of candidates) {
    const directory = socketDirectory(candidate)
    if (!path.isAbsolute(directory) || checked.has(directory)) continue
    checked.add(directory)
    if (await isDirectory(directory)) await stopMonpmDaemon(monpm, config, command, candidate)
  }
}

export function rootServiceUnit(monpm, config, env) {
  const id = createHash('sha256').update(config).digest('hex').slice(0, 16)
  const header = `# EDEN SharedWorkspace ${id}\n`
  const contents = `${header}[Unit]
Description=EDEN shared workspace host
After=network.target

[Service]
Type=simple
ExecStart=${quote(monpm, false)} daemon -config ${quote(config)}
WorkingDirectory=${unitText(path.posix.dirname(config))}
Environment=${quote(`HOME=${env.HOME}`, false)} ${quote(`XDG_CACHE_HOME=${env.XDG_CACHE_HOME}`, false)}
UnsetEnvironment=XDG_RUNTIME_DIR
KillMode=process
Restart=on-failure
RestartSec=2

[Install]
WantedBy=multi-user.target
`
  return { name: `eden-shared-host-${id}.service`, header, contents }
}

async function rootService(monpm, config, command, env) {
  const { name, header, contents } = rootServiceUnit(monpm, config, env)
  const filename = path.join('/etc/systemd/system', name)
  try {
    const info = await fs.lstat(filename)
    if (!info.isFile() || info.isSymbolicLink() || !(await fs.readFile(filename, 'utf8')).startsWith(header)) throw new Error('Service path occupied')
  } catch (error) { if (error.code !== 'ENOENT') throw error }
  await fs.writeFile(filename, contents, { mode: 0o644 })
  await command('systemctl', ['daemon-reload'])
  await command('systemctl', ['enable', name])
  await command('systemctl', ['restart', name])
  await command('systemctl', ['is-enabled', '--quiet', name])
  await command('systemctl', ['is-active', '--quiet', name])
}

export async function installBootService(monpm, config, command, env) {
  if (process.getuid() === 0 && await isDirectory('/run/systemd/system')) await rootService(monpm, config, command, env)
  else {
    await command(monpm, ['service', 'install', '-config', config], env)
    await command(monpm, ['service', 'start', '-config', config], env)
  }
  // Wait for the service's IPC endpoint before a normal CLI call can spawn a detached daemon.
  for (let attempt = 0; attempt < 20; attempt++) {
    if ((await command(monpm, ['daemon', 'status', '-config', config], env)).trim() === 'daemon running') return
    await delay(250)
  }
  throw new Error('系统服务启动后未能连接 MonPM 控制端点')
}
