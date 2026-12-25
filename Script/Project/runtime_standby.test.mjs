import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'

test('foreground workers are claimed once and host close releases the spare', { timeout: 30000 }, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'eden-standby-'))
  const out = path.join(dir, 'standby.mjs')
  const log = path.join(dir, 'started')
  const children = []
  const env = { ...process.env }
  let close
  t.after(async () => {
    await close?.()
    await Promise.all(children.map(async child => {
      if (child.exitCode !== null || child.signalCode !== null) return
      const done = once(child, 'close')
      child.kill()
      await done
    }))
    for (const key of ['EDEN_AGENT_RUNTIME_PREWARM', 'EDEN_AGENT_RUNTIME_HEAP_MB']) {
      if (env[key] === undefined) delete process.env[key]
      else process.env[key] = env[key]
    }
    await rm(dir, { recursive: true, force: true })
  })
  process.env.EDEN_AGENT_RUNTIME_PREWARM = '1'
  process.env.EDEN_AGENT_RUNTIME_HEAP_MB = '256'
  await build({ entryPoints: [fileURLToPath(new URL('../../packages/runtime-pi/src/process-standby.ts', import.meta.url))],
    outfile: out, bundle: true, platform: 'node', format: 'esm', define: { EDEN_BUNDLED_SERVER: 'true' } })
  await writeFile(log, '')
  await writeFile(path.join(dir, 'runtime-process.mjs'), `
    import { appendFileSync } from 'node:fs'
    process.on('message', () => {})
    process.on('disconnect', () => process.exit())
    appendFileSync(new URL('./started', import.meta.url), process.pid + '\\n')
    process.send({ type: 'heartbeat' })
  `)
  const { startRuntimeStandby, takeWorker } = await import(pathToFileURL(out).href)
  const started = async index => {
    for (let i = 0; i < 200; i++) {
      const pid = (await readFile(log, 'utf8')).trim().split(/\s+/)[index]
      if (pid) return Number(pid)
      await delay(25)
    }
    assert.fail('worker did not start')
  }
  const claim = background => {
    const worker = takeWorker(256, undefined, background)
    children.push(worker)
    return worker.pid
  }
  close = startRuntimeStandby()
  const first = await started(0)
  const background = claim(true)
  assert.equal(await started(1), background)
  assert.notEqual(background, first)
  assert.equal(claim(false), first)
  const second = await started(2)
  assert.notEqual(second, first)
  assert.equal(claim(false), second)
  const idle = await started(3)
  await close()
  await close()
  assert.throws(() => process.kill(idle, 0), { code: 'ESRCH' })
  assert.ok(children.every(child => child.connected))
})
