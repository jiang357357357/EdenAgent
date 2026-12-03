// Executed on a Linux SSH host. The caller prefixes a JSON constant named edenDeploymentInput.
import * as fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { installHostRuntime } from './runtime-install.mjs'
import { installBootService, monpmEnvironment, stopDeploymentDaemon } from './boot-service.mjs'

const execute = promisify(execFile)
const input = edenDeploymentInput
const app = 'shared-workspace-host'
const emit = value => process.stdout.write(JSON.stringify(value) + '\n')
const fail = code => { throw new Error(code) }
async function command(executable, args, env) {
  try { return (await execute(executable, args, { env, timeout: 20_000, maxBuffer: 128 * 1024, encoding: 'utf8' })).stdout }
  catch (error) {
    if (input.deploymentRoot) await fs.appendFile(path.join(input.deploymentRoot, 'deployment.log'), JSON.stringify({
      executable, action: args[0], message: error.message, stderr: String(error.stderr ?? '').slice(-8000),
    }) + '\n', { mode: 0o600 })
    throw error
  }
}
async function info(filename) {
  try { return await fs.lstat(filename) } catch (error) { if (error.code === 'ENOENT') return null; throw error }
}
async function regular(filename, directory = false) {
  const value = await info(filename)
  if (value && (value.isSymbolicLink() || (directory ? !value.isDirectory() : !value.isFile()))) fail('unsafe_path')
  return value
}
async function checkHostIdentity(root) {
  const expected = input.expectedHostIdentities ?? []
  const data = path.join(root, 'data'), lan = path.join(data, 'lan')
  await regular(data, true)
  await regular(lan, true)
  const filename = path.join(lan, 'device.json')
  if (!await regular(filename)) {
    if (await regular(path.join(lan, 'lan.sqlite'))) fail('host_identity_missing')
    if (expected.length) fail('host_identity_mismatch')
    return
  }
  let identity
  try {
    identity = JSON.parse(await fs.readFile(filename, 'utf8'))
    const key = createPrivateKey({ key: Buffer.from(identity.privateKey, 'base64url'), format: 'der', type: 'pkcs8' })
    const publicKey = createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64url')
    if (typeof identity.deviceId !== 'string' || key.asymmetricKeyType !== 'ed25519' || publicKey !== identity.publicKey)
      fail('host_identity_invalid')
  } catch { fail('host_identity_invalid') }
  if (expected.length && !expected.some(item => item.deviceId === identity.deviceId && item.publicKey === identity.publicKey))
    fail('host_identity_mismatch')
}
async function prepareDirectory() {
  const root = path.resolve(input.directory || path.join(os.homedir(), '.local/share/eden-shared-host'))
  if (!path.isAbsolute(input.directory || root) || root === '/' || root.split('/').filter(Boolean).length < 2) fail('unsafe_path')
  // Refuse symlinked ancestors and installation directories, including a symlink to another EDEN install.
  let parent = root
  while (parent !== '/') { await regular(parent, true); parent = path.dirname(parent) }
  const stat = await regular(root, true)
  if (stat && stat.uid !== process.getuid()) fail('unsafe_path')
  const markerPath = path.join(root, '.eden-shared-host.json')
  const marker = await regular(markerPath)
  if (marker) {
    const value = JSON.parse(await fs.readFile(markerPath, 'utf8'))
    // SSH authentication and filesystem ownership authorize a new deployment administrator.
    if (value.kind !== 'eden-shared-host') fail('unmanaged_directory')
  } else if (stat && (await fs.readdir(root)).length) fail('unmanaged_directory')
  await checkHostIdentity(root)
  await fs.mkdir(root, { recursive: true, mode: 0o700 })
  await fs.chmod(root, 0o700)
  if (!marker) await fs.writeFile(markerPath, JSON.stringify({ kind: 'eden-shared-host', administrator: input.administrator,
    preparing: true }), { mode: 0o600, flag: 'wx' })
  return { root, markerPath }
}
async function runtime() {
  if (process.platform !== 'linux') fail('linux_required')
  const [major, minor, patch] = process.versions.node.split('.').map(Number)
  if (major < 22 || (major === 22 && (minor < 23 || (minor === 23 && patch < 1)))) fail('node_version')
  let version
  try { version = JSON.parse(await command(input.monpmPath, ['version', '--json'])) } catch { fail('monpm_missing') }
  if (version.ipcProtocolVersion !== 2 || version.maxConfigSchemaVersion < 2) fail('monpm_version')
}
function config(root) {
  return { version: 2, log_dir: path.join(root, 'data/logs'), apps: [{ name: app, command: input.nodePath,
    args: [path.join(root, 'eden-shared-host.mjs'), '--data', path.join(root, 'data'), '--name', input.name,
      '--host', '0.0.0.0', '--port', String(input.servicePort), '--public-address', input.publicAddress], cwd: root,
    env: input.privateLibraryPath ? { LD_LIBRARY_PATH: input.privateLibraryPath } : {},
    auto_start: true, auto_restart: true, ports: [input.servicePort],
    healthcheck: { type: 'tcp', address: `127.0.0.1:${input.servicePort}`, interval_ms: 5000, timeout_ms: 1500,
      retries: 5, start_period_ms: 10000, restart_on_failure: true } }] }
}
async function lock(root) {
  const filename = path.join(root, '.deployment.lock')
  await regular(filename)
  try {
    const owner = JSON.parse(await fs.readFile(filename, 'utf8'))
    try { process.kill(owner.pid, 0); fail('deployment_busy') } catch (error) { if (error.code !== 'ESRCH') throw error }
    await fs.unlink(filename)
  } catch (error) { if (error.code !== 'ENOENT') throw error }
  const handle = await fs.open(filename, 'wx', 0o600)
  await handle.writeFile(JSON.stringify({ pid: process.pid })); await handle.close()
  return () => fs.unlink(filename)
}
async function startBootService(config, env) {
  if (!input.installService) return false
  try {
    await installBootService(input.monpmPath, config, command, env)
    return true
  } catch (error) {
    const reason = String(error.stderr || error.message).trim().slice(-600)
    await fs.appendFile(path.join(input.deploymentRoot, 'deployment.log'), JSON.stringify({
      event: 'boot_service_unavailable', reason,
    }) + '\n', { mode: 0o600 })
    emit({ event: 'boot_service_unavailable', reason })
    return false
  }
}
async function install(root, markerPath) {
  const entry = path.join(root, 'eden-shared-host.mjs'), cfg = path.join(root, 'shared-host.monpm.json')
  const env = await monpmEnvironment()
  const previous = await regular(cfg)
  const backup = path.join(root, '.deployment-backup')
  if (await info(backup)) fail('deployment_recovery_required')
  await regular(entry)
  await regular(path.join(root, 'data'), true)
  await regular(path.join(root, 'data/host-setup.json'))
  await regular(path.join(root, 'data/logs'), true)
  if (previous) {
    const old = JSON.parse(await fs.readFile(cfg, 'utf8'))
    if (old.version !== 2 || old.apps?.length !== 1 || old.apps[0].name !== app || old.apps[0].args?.[0] !== entry) fail('unmanaged_directory')
  }
  emit({ phase: 'uploading' })
  const bytes = Buffer.from(input.contentBase64, 'base64')
  if (createHash('sha256').update(bytes).digest('hex') !== input.sha256) fail('hash_mismatch')
  const stage = await fs.mkdtemp(path.join(root, '.upload-'))
  try {
    const entryStage = path.join(stage, 'host.mjs'), configStage = path.join(stage, 'config.json'), setupStage = path.join(stage, 'setup.json')
    await fs.writeFile(entryStage, bytes, { mode: 0o600, flag: 'wx' })
    await fs.writeFile(configStage, JSON.stringify(config(root), null, 2), { mode: 0o600, flag: 'wx' })
    await fs.writeFile(setupStage, JSON.stringify({ schemaVersion: 1, capability: 'workspace.publish.v2',
      administrators: [input.administrator], registration: input.registration }), { mode: 0o600, flag: 'wx' })
    await command(process.execPath, ['--check', entryStage])
    await command(input.monpmPath, ['config', 'check', '-config', configStage, '-json'])
    if (previous) {
      await fs.mkdir(backup, { mode: 0o700 })
      await fs.copyFile(entry, path.join(backup, 'eden-shared-host.mjs'))
      await fs.copyFile(cfg, path.join(backup, 'shared-host.monpm.json'))
      if (await regular(path.join(root, 'data/host-setup.json'))) await fs.copyFile(path.join(root, 'data/host-setup.json'), path.join(backup, 'host-setup.json'))
      await stopDeploymentDaemon(input.monpmPath, cfg, command, env)
    }
    await fs.mkdir(path.join(root, 'data'), { recursive: true, mode: 0o700 })
    await fs.rename(setupStage, path.join(root, 'data/host-setup.json'))
    await fs.rename(entryStage, entry); await fs.rename(configStage, cfg)
    await fs.writeFile(markerPath, JSON.stringify({ kind: 'eden-shared-host', administrator: input.administrator,
      sha256: input.sha256, installedAt: Date.now() }), { mode: 0o600 })
    emit({ phase: 'starting' })
    const bootService = await startBootService(cfg, env)
    await command(input.monpmPath, ['reload', '-config', cfg], env)
    await command(input.monpmPath, ['start', app, '-config', cfg], env)
    emit({ event: 'started', address: input.publicAddress, bootService })
    return { cfg, env, bootService, backup: previous ? backup : undefined }
  } finally {
    // Only remove the exact temporary directory created by this invocation.
    for (const name of ['host.mjs', 'config.json', 'setup.json']) await fs.unlink(path.join(stage, name)).catch(error => { if (error.code !== 'ENOENT') throw error })
    await fs.rmdir(stage)
  }
}
async function registeredHost(cfg, env) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const text = await command(input.monpmPath, ['logs', app, '-config', cfg, '-stream', 'stdout', '-tail', '80'], env)
    let result
    for (const line of text.split('\n')) {
      try {
        const item = JSON.parse(line.slice(line.indexOf('{')))
        if (item.event === 'shared_host_ready' && item.registrationId === input.registration.id) result = item
      } catch { /* MonPM also emits human-readable log headers. */ }
    }
    if (result) return result
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  fail('host_not_ready')
}
try {
  emit({ phase: 'preflight' }); await runtime()
  const { root, markerPath } = await prepareDirectory(), release = await lock(root)
  try {
    input.deploymentRoot = root
    emit({ event: 'prepared', directory: root })
    emit({ phase: 'dependencies' })
    const installed = await installHostRuntime(root, input.runtime)
    input.nodePath = installed.node; input.monpmPath = installed.monpm
    input.privateLibraryPath = input.runtime.usePrivateLibraries ? installed.libraryPath : undefined
    const { cfg, env, bootService, backup } = await install(root, markerPath)
    const ready = await registeredHost(cfg, env)
    if (backup) {
      for (const name of ['eden-shared-host.mjs', 'shared-host.monpm.json', 'host-setup.json'])
        await fs.unlink(path.join(backup, name)).catch(error => { if (error.code !== 'ENOENT') throw error })
      await fs.rmdir(backup)
    }
    emit({ event: 'ready', deviceId: ready.deviceId, publicKey: ready.publicKey, name: ready.name,
      registrationId: ready.registrationId, address: input.publicAddress, directory: root, bootService })
  } finally { await release() }
} catch (error) {
  emit({ event: 'error', code: error.message }); process.exitCode = 1
}
