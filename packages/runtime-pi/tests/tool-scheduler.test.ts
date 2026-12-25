import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createIsolatedRuntime, createRuntime, type RuntimeTool } from '../src/index.ts'
import { ToolScheduler } from '../src/tool-scheduler.ts'
import { callbacks, recordedModel } from './recorded-model.ts'

for (const create of [createRuntime, createIsolatedRuntime]) test(create.name + ' overlaps reads and preserves write barriers and receipt order', async t => {
  const calls = ['slow', 'fast', 'write', 'last']
  const model = await recordedModel([{ calls }, { text: 'done' }])
  const log: string[] = []
  const record = callbacks()
  const tools: RuntimeTool[] = calls.map(name => ({
    name, revision: '1', description: name, parameters: { type: 'object', properties: {} },
    executionMode: name === 'write' ? 'sequential' : 'parallel',
    async execute() {
      log.push(name)
      if (name === 'slow') await delay(35)
      log.push('end:' + name)
      if (name === 'fast') throw new Error('fixture')
      return name
    },
  }))
  try {
    const runtime = create({ sessionId: 'batch', model: model.config, systemPrompt: '', tools,
      callbacks: { ...record.handlers, async event(kind, payload) {
        if (kind === 'tool_execution_start') log.push('start:' + (payload as {toolName: string}).toolName)
      } } })
    t.after(() => runtime.dispose?.())
    await runtime.prompt('batch')
    assert.deepEqual(log.filter(item => !item.startsWith('start:')),
      ['slow', 'fast', 'end:fast', 'end:slow', 'write', 'end:write', 'last', 'end:last'])
    assert.ok(log.indexOf('start:write') > log.indexOf('end:slow'))
    const messages = model.requests[1]!.messages as {role: string; tool_call_id?: string}[]
    assert.deepEqual(messages.filter(m => m.role === 'tool').map(m => m.tool_call_id), calls.map((_, i) => 'batch-' + i))
  } finally { await model.close() }
})

test('limits ordinary and expensive operations and cancels queued writes', async () => {
  const scheduler = new ToolScheduler()
  for (const heavy of [true, false]) {
    let active = 0, peak = 0
    await Promise.all(Array.from({ length: 12 }, () => scheduler.run(true, heavy, undefined, async () => {
      peak = Math.max(peak, ++active)
      await delay(3)
      active--
    })))
    assert.equal(peak, heavy ? 2 : 6)
  }
  const controller = new AbortController()
  const read = scheduler.run(true, false, undefined, () => delay(10))
  let wrote = false
  const write = scheduler.run(false, false, controller.signal, async () => { wrote = true })
  controller.abort()
  await assert.rejects(write, /abort/i)
  await read
  assert.equal(wrote, false)
})
