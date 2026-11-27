import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createSharedLanRuntime } from '../index.ts'
import { LanError } from '../lan/contracts.ts'
import type { LanTransport } from '../lan/transport.ts'

test('authenticated cloud host classification survives re-pairing, client restart and host offline', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'eden-host-modes-'))
  const options = { active: () => true, canPublish: () => true, discovery: false, host: '127.0.0.1' }
  const cloud = await createSharedLanRuntime({ ...options, dataRoot: path.join(root, 'cloud'), dedicated: true })
  let client = await createSharedLanRuntime({ ...options, dataRoot: path.join(root, 'client') })
  const id = cloud.network().deviceId
  try {
    await client.connectHost(cloud.invite().code)
    assert.equal((await client.hosts()).hosts.find(host => host.deviceId === id)?.dedicated, true)
    await client.connectHost(cloud.invite().code)
    await client.close(); await cloud.close()
    client = await createSharedLanRuntime({ ...options, dataRoot: path.join(root, 'client') })
    const offline = (await client.hosts()).hosts.find(host => host.deviceId === id)
    assert.equal(offline?.dedicated, true)
    assert.equal(offline?.reachable, false)
  } finally { await client.close(); await cloud.close(); rmSync(root, { recursive: true, force: true }) }
})

test('LAN pairing accepts a bare private IP and port and rejects a public address', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'eden-lan-mode-'))
  const options = { active: () => true, canPublish: () => true, discovery: false, host: '127.0.0.1' }
  const host = await createSharedLanRuntime({ ...options, dataRoot: path.join(root, 'host') })
  const client = await createSharedLanRuntime({ ...options, dataRoot: path.join(root, 'client') })
  try {
    await assert.rejects(client.pair(host.invite().code, '203.0.113.10:40195'))
    await client.pair(host.invite().code, `127.0.0.1:${host.network().port}`)
    const peer = (await client.hosts()).hosts.find(value => value.deviceId === host.network().deviceId)
    assert.equal(peer?.reachable, true); assert.equal(peer?.dedicated, false)
  } finally { await client.close(); await host.close(); rmSync(root, { recursive: true, force: true }) }
})

test('a saved cloud pairing remains visible across failed capability probing and client restart, then recovers administrator rights', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'eden-cloud-pending-'))
  const options = { active: () => true, canPublish: () => true, discovery: false, host: '127.0.0.1' }
  const clientOptions = { ...options, dataRoot: path.join(root, 'client'), connectionPosture: 'cloud' as const }
  let client = await createSharedLanRuntime(clientOptions)
  const cloud = await createSharedLanRuntime({ ...options, dataRoot: path.join(root, 'cloud'), dedicated: true,
    administrators: [client.deploymentIdentity()] })
  const transport = cloud.remote as LanTransport, receive = transport.receive.bind(transport)
  let unavailable = true
  transport.receive = value => unavailable ? Promise.reject(new LanError(503, 'fixture capability unavailable')) : receive(value)
  try {
    const paired = await client.connectHost(cloud.invite().code, `http://127.0.0.1:${cloud.network().port}`)
    let host = (await client.hosts()).hosts.find(value => value.deviceId === paired.deviceId)
    assert.equal(host?.reachable, false)
    assert.equal(host?.dedicated, true)
    assert.equal(host?.canManage, false, 'Unconfirmed connections cannot claim administrator rights')
    assert.equal(client.network().peers.find(value => value.deviceId === paired.deviceId)?.paired, true)
    await client.close(); client = await createSharedLanRuntime(clientOptions)
    host = (await client.hosts()).hosts.find(value => value.deviceId === paired.deviceId)
    assert.equal(host?.reachable, false, 'The account SQLite pairing survives client restart')
    unavailable = false
    host = (await client.hosts()).hosts.find(value => value.deviceId === paired.deviceId)
    assert.equal(host?.reachable, true)
    assert.equal(host?.canManage, true, 'An invited device already pinned as administrator retains that role')
  } finally { await client.close(); await cloud.close(); rmSync(root, { recursive: true, force: true }) }
})
