import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rootServiceUnit, stopMonpmDaemon } from '../host/boot-service.mjs'

test('managed daemon shutdown addresses only its exact configuration', async () => {
  const calls = []
  const env = { HOME: '/root', XDG_CACHE_HOME: '/root/.cache', XDG_RUNTIME_DIR: '' }
  await stopMonpmDaemon('/private/monpm', '/private/service.json', async (...args) => { calls.push(args) }, env)
  assert.deepEqual(calls, [['/private/monpm', ['daemon', 'shutdown', '-config', '/private/service.json'], env]])
})
test('systemd root unit uses an absolute working directory and the same MonPM environment as the installer', () => {
  const env = { HOME: '/root', XDG_CACHE_HOME: '/root/.cache', XDG_RUNTIME_DIR: '' }
  const { contents } = rootServiceUnit('/root/Shared $ workspace/monpm', '/root/Shared $ workspace/shared-host.monpm.json', env)
  assert.ok(contents.includes('WorkingDirectory=/root/Shared $ workspace\n'))
  assert.ok(contents.includes('ExecStart="/root/Shared $ workspace/monpm" daemon -config "/root/Shared $$ workspace/shared-host.monpm.json"\n'))
  assert.ok(contents.includes('Environment="HOME=/root" "XDG_CACHE_HOME=/root/.cache"\nUnsetEnvironment=XDG_RUNTIME_DIR\n'))
})
for (const reason of ['no such file or directory', 'connection refused']) {
  test(`first installation can register a boot service when daemon IPC reports ${reason}`, async () => {
    await stopMonpmDaemon('/private/monpm', '/private/service.json', async () => {
      throw Object.assign(new Error('exit 1'), { stderr: `dial unix /run/user/1000/monpm/ours.sock: connect: ${reason}\n` })
    })
  })
}
test('daemon shutdown permission, timeout and executable errors remain failures', async () => {
  for (const stderr of ['dial unix /run/ours.sock: connect: permission denied\n', '', 'unrelated no such file or directory']) {
    const error = Object.assign(new Error('failure'), { stderr })
    await assert.rejects(stopMonpmDaemon('/private/monpm', '/private/service.json', async () => { throw error }), value => value === error)
  }
})
