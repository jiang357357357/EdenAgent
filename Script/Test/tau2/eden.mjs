// One EDEN runtime per simulation. Only the simulator's tools cross this boundary.
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { createRuntime } from '@eden/runtime-pi'
import { sessionPromptContent } from '../../../Server/src/modules/sessions/turn/session-prompt.ts'
import { SESSION_SYSTEM_RULES, SESSION_HOST_RULES } from '../../../Server/src/model-prompts/session.ts'

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
const read = async () => JSON.parse((await lines.next()).value)
const send = value => process.stdout.write(JSON.stringify(value) + '\n')
const init = await read()
const context = sessionPromptContent({})
if (!context.prompt.startsWith(SESSION_SYSTEM_RULES)) throw Error('unexpected EDEN system prefix')
const prefix = init.variant === 'A'
  ? SESSION_HOST_RULES + context.prompt.slice(SESSION_SYSTEM_RULES.length)
  : context.prompt
const replies = new Map()
let last
const runtime = await createRuntime({
  sessionId: randomUUID(),
  systemPrompt: prefix + '\n\n' + init.policy,
  model: { provider: 'deepseek', id: 'deepseek-flash', baseUrl: 'https://api.deepseek.com/v1',
    apiKey: process.env.DEEPSEEK_API_KEY, contextWindow: 131072, maxTokens: 4096, reasoning: 'off',
    sampling: { temperature: 0 } },
  tools: init.tools.map(tool => ({ ...tool, revision: 'tau2', exposure: 'direct',
    async execute(_, { callId }) {
      if (!replies.has(callId)) throw Error('missing telecom tool response')
      const result = replies.get(callId)
      replies.delete(callId)
      return result
    } })),
  callbacks: {
    async checkpoint() {}, async request() {},
    async event(kind, { message }) {
      if (kind !== 'message_end' || message.role !== 'assistant' || message.stopReason === 'error') return
      const calls = message.content.filter(b => b.type === 'toolCall')
        .map(({ id, name, arguments: args }) => ({ id, name, arguments: args }))
      last = { content: message.content.filter(b => b.type === 'text').map(b => b.text).join(''),
        tool_calls: calls.length ? calls : null, usage: message.usage }
      if (calls.length) {
        send(last)
        last = null
        for (const item of (await read()).results) replies.set(item.id, item.content)
        if (calls.some(call => !replies.has(call.id))) throw Error('mismatched telecom tool call')
      }
    },
  },
})
for (;;) {
  const input = await lines.next()
  if (input.done) break
  last = null
  await runtime.prompt(JSON.parse(input.value).text)
  if (!last) throw Error('no final assistant message')
  send(last)
}
await runtime.dispose?.()
