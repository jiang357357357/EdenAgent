import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createSharedLanRuntime } from '../index.ts'

test('SSH registration replaces the sole administrator, preserves libraries and ordinary members, and survives restart', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'eden-deployment-admin-'))
  const common = { active: () => true, canPublish: () => true, discovery: false, host: '127.0.0.1' }
  const old = await createSharedLanRuntime({ ...common, dataRoot: path.join(root, 'old'), connectionPosture: 'cloud' })
  const currentOptions = { ...common, dataRoot: path.join(root, 'current'), connectionPosture: 'cloud' as const }
  let current = await createSharedLanRuntime(currentOptions)
  const member = await createSharedLanRuntime({ ...common, dataRoot: path.join(root, 'member'), connectionPosture: 'cloud' })
  const registration = () => ({ id: randomUUID(), key: randomBytes(32).toString('base64url'), name: '管理员子机' })
  const first = registration(), next = registration()
  const hostOptions = { ...common, dataRoot: path.join(root, 'host'), dedicated: true, port: 0 }
  let host = await createSharedLanRuntime({ ...hostOptions, administrators: [old.deploymentIdentity()], administratorRegistration: first })
  hostOptions.port = host.network().port
  const connect = (client: typeof current, key: string) => client.connectDeployedHost({ ...host.deploymentIdentity(), name: '测试主机' }, key, `http://127.0.0.1:${host.network().port}`)
  try {
    // No invitation is created or decoded for the deploying client.
    await connect(old, first.key)
    const id = host.network().deviceId
    const sourceDirectory = path.join(root, 'source'); mkdirSync(sourceDirectory)
    const space = await old.hostRequest<{ space: { id: string } }>(id, 'POST', 'spaces', { name: '保留的资料库', sourceDirectory, confirmSource: true })
    await member.connectHost(host.invite().code, `http://127.0.0.1:${host.network().port}`)
    await old.hostRequest(id, 'PUT', `spaces/${space.space.id}/members`, { deviceId: member.network().deviceId, role: 'viewer' })
    await host.close()
    host = await createSharedLanRuntime({ ...hostOptions, administrators: [current.deploymentIdentity()], administratorRegistration: next })
    await connect(current, next.key)
    assert.equal((await current.hostRequest<{ canManage: boolean }>(id, 'GET', 'capabilities')).canManage, true)
    await current.close(); current = await createSharedLanRuntime(currentOptions)
    assert.equal((await current.hosts()).hosts.find(value => value.deviceId === id)?.canManage, true,
      'Restarting the deploying client restores its administrator connection from the account SQLite database')
    assert.equal((await old.hostRequest<{ canManage: boolean }>(id, 'GET', 'capabilities')).canManage, false)
    await assert.rejects(old.hostRequest(id, 'POST', 'pairing/invite'), /管理员/)
    assert.equal((await member.hostRequest<{ spaces: { id: string }[] }>(id, 'GET', 'spaces')).spaces[0]?.id, space.space.id)
    await host.close()
    host = await createSharedLanRuntime({ ...hostOptions, administrators: [current.deploymentIdentity()], administratorRegistration: next })
    await connect(current, next.key)
    assert.equal((await current.hostRequest<{ canManage: boolean }>(id, 'GET', 'capabilities')).canManage, true)
  } finally {
    await host.close(); await old.close(); await current.close(); await member.close()
    rmSync(root, { recursive: true, force: true })
  }
})
