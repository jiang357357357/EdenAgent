import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { WebSocket } from 'ws'

const artifact = path.resolve(process.env.EDEN_AGENT_ARTIFACT_ENTRY || fileURLToPath(new URL('../../dist/server/main.mjs', import.meta.url)))
async function host(root, origin, coreBaseUrl) {
  const token = (origin === 'local' ? 'l' : 'm').repeat(43)
  const child = fork(artifact, [], { cwd: root, execArgv: [], stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { PATH: process.env.PATH, EDEN_AGENT_RUNTIME_ORIGIN: origin, EDEN_AGENT_DATA_ROOT: path.join(root, origin),
      EDEN_AGENT_CAPABILITY_TOKEN: token, EDEN_AGENT_PORT: '0', EDEN_AGENT_OS_PORT: '0', EDEN_AGENT_LOG_FORMAT: 'json',
      EDEN_AGENT_SPAWN_MS: String(Date.now()),
      ...(coreBaseUrl ? { MON_CORE_BASE_URL: coreBaseUrl } : {}) } })
  let stderr = '', stdout = ''
  child.stderr.on('data', data => { stderr = (stderr + data).slice(-8000) })
  const exit = once(child, 'exit')
  let closed = false
  async function close() {
    if (closed) return
    closed = true
    if (child.exitCode !== null || child.signalCode !== null) return
    child.send('shutdown')
    const timer = setTimeout(() => child.kill('SIGKILL'), 12000)
    try { const [code, signal] = await exit; assert.equal(signal, null); assert.equal(code, 0, stderr) }
    finally { clearTimeout(timer) }
  }
  try {
    let timing
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Artifact startup timeout: ${stderr}`)), 15000)
      child.once('exit', () => { clearTimeout(timer); reject(new Error(`Artifact exited before listening: ${stderr}`)) })
      child.stdout.on('data', chunk => {
        stdout += chunk
        const lines = stdout.split('\n'); stdout = lines.pop()
        for (const line of lines) {
          let event; try { event = JSON.parse(line) } catch { continue }
          if (event.event === 'server.startup.timing' && event.area === 'process') timing = event
          if (event.event === 'server.listening') { clearTimeout(timer); resolve(event.port) }
        }
      })
    })
    assert.equal(timing?.origin, origin)
    for (const phase of ['spawn', 'entryImports', 'diagnostics', 'configModule', 'config', 'runtimeModules', 'startServer']) {
      assert.ok(timing.stagesMs[phase] >= 0, phase)
    }
    const stages = Object.values(timing.stagesMs)
    assert.ok(Math.abs(stages.reduce((sum, ms) => sum + ms, 0) - timing.totalMs) <= (stages.length + 1) / 2)
    return { port, token, close }
  } catch (error) { child.kill('SIGKILL'); await exit; throw error }
}

async function client(server, origin) {
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}/rpc`, ['eden-agent-rpc-v3', `eden-agent-token.${server.token}`])
  await once(socket, 'open')
  let nextId = 0
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId
    const timer = setTimeout(() => { socket.off('message', receive); reject(new Error(`RPC timeout: ${method}`)) }, 5000)
    function receive(data) {
      const value = JSON.parse(data.toString())
      if (value.id !== id) return
      clearTimeout(timer); socket.off('message', receive)
      value.error ? reject(new Error(JSON.stringify(value.error))) : resolve(value.result)
    }
    socket.on('message', receive); socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
  })
  try { await rpc('initialize', { protocolVersion: 3, runtimeOrigin: origin, clientName: 'artifact-test', clientVersion: '1', capabilities: [],
    ...(origin === 'mon' ? { coreToken: 'artifact-account' } : {}) }) }
  catch (error) { socket.terminate(); throw error }
  return { rpc, close: () => socket.terminate() }
}

test('built dual hosts isolate sessions and blobs and preserve local state after process restart', { timeout: 60000 }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'eden-artifact-live-'))
  const servers = [], clients = []
  const core = createServer((request, response) => {
    if (request.headers.authorization !== 'Token artifact-account') { response.writeHead(401).end(); return }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: '101' }))
  })
  core.listen(0, '127.0.0.1'); await once(core, 'listening')
  t.after(async () => {
    for (const client of clients) client.close()
    await Promise.all(servers.map(server => server.close()))
    core.closeAllConnections(); await new Promise(resolve => core.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  const local = await host(root, 'local'); servers.push(local)
  const mon = await host(root, 'mon', `http://127.0.0.1:${core.address().port}`); servers.push(mon)
  const localClient = await client(local, 'local'); clients.push(localClient)
  const monClient = await client(mon, 'mon'); clients.push(monClient)
  const session = await localClient.rpc('session.create', { title: 'Persisted artifact session', participants: [] })
  assert.deepEqual(await monClient.rpc('session.list', {}), [])
  const upload = await fetch(`http://127.0.0.1:${local.port}/blobs`, { method: 'POST', headers: { Authorization: `Bearer ${local.token}`, 'Content-Type': 'text/plain' }, body: 'local-only' })
  assert.equal(upload.status, 200)
  const blob = await upload.json()
  assert.equal((await fetch(`http://127.0.0.1:${mon.port}/blobs/${blob.id}`, { headers: { Authorization: `Bearer ${mon.token}`, 'x-eden-core-token': 'artifact-account' } })).status, 404)
  assert.equal((await fetch(`http://127.0.0.1:${local.port}/blobs/${blob.id}`, { headers: { Authorization: `Bearer ${mon.token}` } })).status, 401)
  assert.equal((await localClient.rpc('skill.catalog_status', {})).error, null)
  for (const connection of [localClient, monClient]) {
    const skills = await connection.rpc('skill.list', {})
    assert.deepEqual(skills.map(skill => skill.name).sort(), ['browser','character-stickers','contact','cua-computer-use','douyin','environment-doctor','esp32','memory','reminders','self-awake','shared-library','ui-development','video-context','web-research','workspace'])
    assert.ok(skills.every(skill => skill.content === null))
  }
  localClient.close(); await local.close()
  const restarted = await host(root, 'local'); servers.push(restarted)
  const restored = await client(restarted, 'local'); clients.push(restored)
  assert.equal((await restored.rpc('session.read', { sessionId: session.id })).title, 'Persisted artifact session')
  const download = await fetch(`http://127.0.0.1:${restarted.port}/blobs/${blob.id}`, { headers: { Authorization: `Bearer ${restarted.token}` } })
  assert.equal(await download.text(), 'local-only')
})
