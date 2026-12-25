import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime, outputLimitMessage } from '../src/index.ts'
import { callbacks, recordedModel } from './recorded-model.ts'

for (const reply of [{ thinking: 'fixture', text: '' }, { text: 'partial' }, { tool: 'effect', input: {} }]) {
  test('length interrupts without retry or tool execution: ' + Object.keys(reply).join(','), async () => {
    const fixture = await recordedModel([{ ...reply, truncated: true }])
    const record = callbacks()
    const responses: unknown[] = []
    let calls = 0
    const runtime = createRuntime({ sessionId: 'limit', systemPrompt: '', model: fixture.config,
      tools: [{ name: 'effect', revision: '1', description: 'effect', parameters: { type: 'object' }, async execute() { calls++; return null } }],
      callbacks: { ...record.handlers, async response(snapshot) { responses.push(snapshot) } } })
    try {
      const result = await runtime.prompt('fixture') as Record<string, unknown>
      assert.equal(result.stopReason, 'error')
      assert.equal(result.errorMessage, outputLimitMessage)
      assert.equal(fixture.requests.length, 1)
      assert.equal(calls, 0)
      assert.match(JSON.stringify(responses), /"stopReason":"length"/)
      if (reply.text) assert.match(JSON.stringify(result), /partial/)
    } finally { await fixture.close() }
  })
}
