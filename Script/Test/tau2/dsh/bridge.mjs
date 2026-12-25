import { createInterface } from 'node:readline'
import { gatewayModel } from '../../harbor_eval/models.mjs'
import { randomUUID } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import { DeepSeekAdapter, resolveAdapterOptions } from '@deepseek-ai/dsh-llm-deepseek'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
const read = async () => JSON.parse((await lines.next()).value)
const send = value => process.stdout.write(JSON.stringify(value) + '\n')
const init = await read()
const ctx = new Context()
await ctx.plugin(LlmRuntime)
await ctx.plugin(SessionStore)
await ctx.plugin(SessionProjectionRegistry)
await ctx.plugin(SystemPrompt, {
  personaPrefix: 'You are a coding agent powered by the {{model}} model.\n\n' + init.policy,
})
await ctx.plugin(ToolRuntime)
await ctx.plugin(AgentRegistry)
await ctx.plugin(AgentLoop, { agents: [] })
const id = randomUUID()
const modelId = gatewayModel(init.examModel)
const options = resolveAdapterOptions({ thinking: init.reasoning === 'high' ? 'enabled' : 'disabled',
  ...(modelId ? { baseURL: 'https://ai.rwhub.net/v1', models: [{ id: modelId, contextWindow: 131072, maxTokens: 4096 }] } : {}),
  ...(init.reasoning === 'high' ? { reasoningEffort: 'high' } : {}), maxTokens: 4096, defaultContextWindow: 131072 })
// AgentLoop does not expose sampling options. Match the EDEN test temperature.
class TelecomAdapter extends DeepSeekAdapter {
  async prepareCall(...args) {
    const call = await super.prepareCall(...args)
    if (init.reasoning === 'high') return call
    return { ...call, stream: request => call.stream({ ...request, temperature: 0 }) }
  }
}
ctx.llm.registerAdapter(['deepseek'], new TelecomAdapter({
  options: () => options,
  resolveAuth: async () => ({ headers: modelId ? { authorization: 'Bearer ' + process.env.RWHUB_KEY }
    : { 'x-api-key': process.env.DEEPSEEK_API_KEY } }),
  resolveUserId: () => id,
  prepareExtensions: async () => ({ fields: {}, accept: async () => {} }),
}))

// One model message can contain several calls. Exchange the entire batch once.
let lastStep, pending
function exchange(agent) {
  const event = agent.session.snapshotEvents().findLast(e => e.type === 'assistant/message')
  if (!event || event.seq === lastStep) throw Error('No new DSH assistant message')
  lastStep = event.seq
  const { message, usage } = event.data
  const calls = message.content.filter(b => b.type === 'tool-call')
    .map(b => ({ id: b.id, name: b.name, arguments: JSON.parse(b.arguments) }))
  send({ content: message.content.filter(b => b.type === 'text').map(b => b.text).join(''),
    usage, tool_calls: calls.length ? calls : null })
  if (calls.length) return read().then(({ results }) => new Map(results.map(r => [r.id, r.content])))
}

for (const schema of init.tools) {
  ctx.tools.register({
    ...schema,
    output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
    async execute(_, { callId }) {
      pending ??= exchange(agent)
      const results = await pending
      if (!results.has(callId)) throw Error('Unmatched Telecom tool result')
      const text = results.get(callId)
      results.delete(callId)
      if (!results.size) pending = undefined
      return text
    },
  })
}
const agent = await ctx.agentLoop.create(SessionId(id), { provider: 'deepseek', model: modelId ?? 'deepseek-flash' })
if (init.handshake) send({ ready: true })
for (;;) {
  const input = await lines.next()
  if (input.done) break
  const idle = new Promise(resolve => {
    const off = ctx.on('agent/status', e => {
      if (e.agent === agent && e.status === 'idle') { off(); resolve() }
    })
  })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: JSON.parse(input.value).text }],
    source: { kind: 'user' } }))
  await idle
  exchange(agent)
}
