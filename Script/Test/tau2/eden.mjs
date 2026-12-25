// One EDEN runtime per simulation. Only the simulator's tools cross this boundary.
import { createInterface } from 'node:readline'
import { gatewayModel } from '../harbor_eval/models.mjs'
import { randomUUID } from 'node:crypto'
import { createRuntime } from '@eden/runtime-pi'
import { sessionPromptContent } from '../../../Server/src/modules/sessions/turn/session-prompt.ts'
import { SESSION_SYSTEM_RULES, SESSION_HOST_RULES } from '../../../Server/src/model-prompts/session.ts'

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
const read = async () => JSON.parse((await lines.next()).value)
const send = value => process.stdout.write(JSON.stringify(value) + '\n')
const init = await read()
const modelId = gatewayModel(init.examModel)
const maxTokens = init.maxTokens ?? 4096
if (![4096, 8192, 16384].includes(maxTokens)) throw Error('Invalid evaluation output limit')
// Diagnostics are opt-in. Never serialize raw errors, prompts, shell data or headers.
const trace = data => { if (init.diagnostics) send({ bridgeTrace: data }) }
let failure
function classify(text = '', status) {
  if (/context (length|window)|too many input tokens/i.test(text)) return 'context_limit'
  if (/insufficient_quota|billing|quota exceeded/i.test(text)) return 'quota'
  if (/timeout|timed out/i.test(text)) return 'timeout'
  if (/ECONNRESET|EPIPE|fetch failed|connection|socket|network|terminated/i.test(text)) return 'transport'
  if (/invalid json|JSON parse|unexpected token/i.test(text)) return 'invalid_json'
  const code = status >= 400 ? status : String(text).match(/^([45]\d\d)\b/)?.[1]
  return code ? 'http_' + code : 'provider_error'
}
const context = sessionPromptContent({})
if (!context.prompt.startsWith(SESSION_SYSTEM_RULES)) throw Error('unexpected EDEN system prefix')
const TOOL_ARGUMENT_RULES = '【工具参数】按工具定义填写类型、单位和标识符。名称沿用用户原文，不擅自扩写或附加解释。只填用户要求或任务必需的可选参数，不猜测筛选条件。多项请求逐项核对对象、条件和对应关系，按工具声明的批量能力组织调用，避免遗漏和重复。'
const prefix = init.variant === 'A'
  ? SESSION_HOST_RULES + context.prompt.slice(SESSION_SYSTEM_RULES.length)
  : init.argumentTrial
    ? SESSION_SYSTEM_RULES + '\n' + TOOL_ARGUMENT_RULES + context.prompt.slice(SESSION_SYSTEM_RULES.length)
    : context.prompt
const replies = new Map()
let last
const runtime = await createRuntime({
  sessionId: randomUUID(),
  systemPrompt: prefix + '\n\n' + init.policy,
  model: modelId ? {
    provider: 'rwhub', id: modelId, baseUrl: 'https://ai.rwhub.net/v1',
    apiKey: process.env.RWHUB_KEY, contextWindow: 131072, maxTokens, reasoning: 'high',
  } : { provider: 'deepseek', id: 'deepseek-flash', baseUrl: 'https://api.deepseek.com/v1',
    apiKey: process.env.DEEPSEEK_API_KEY, contextWindow: 131072, maxTokens, reasoning: init.reasoning ?? 'off',
    sampling: { temperature: 0 } },
  tools: init.tools.map(tool => ({ ...tool, revision: 'tau2', exposure: 'direct',
    async execute(_, { callId }) {
      if (!replies.has(callId)) throw Error('missing telecom tool response')
      const result = replies.get(callId)
      replies.delete(callId)
      return result
    } })),
  callbacks: {
    async checkpoint() {},
    async request({ requestId, operationId, attempt, payload }) {
      trace({ kind: 'request', requestId, operationId, attempt, limit: payload.max_completion_tokens ?? payload.max_tokens })
    },
    async event(kind, data) {
      if (kind === 'model_phase') {
        trace({ kind, requestId: data.requestId, stage: data.stage })
      }
      if (kind === 'model_transport') {
        const { requestId, attempt, status, durationMs, stopReason } = data
        trace({ kind, requestId, attempt, status, durationMs, stopReason })
        failure = ['length', 'error', 'aborted'].includes(stopReason)
          ? { requestId, status, stopReason, reason: stopReason === 'length' ? 'output_limit' : stopReason }
          : undefined
      }
      if (['model_request_retry', 'model_request_retry_finished', 'retry_scheduled', 'retry_finished'].includes(kind)) {
        const { attempt, attempts, delayMs, success } = data
        trace({ kind, attempt, attempts, delayMs, success })
      }
      const { message } = data
      if (kind !== 'message_end' || message.role !== 'assistant') return
      if (['error', 'aborted'].includes(message.stopReason)) {
        failure ??= { stopReason: message.stopReason, reason: message.stopReason }
        if (failure.reason === 'error') failure.reason = classify(message.errorMessage, failure.status)
        if (!failure.status && failure.reason.startsWith('http_')) {
          failure.status = Number(failure.reason.slice(5))
          failure.statusSource = 'provider_error'
        }
        last = { bridgeError: failure, usage: message.usage }
        return
      }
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
if (init.handshake) send({ ready: true })
for (;;) {
  const input = await lines.next()
  if (input.done) break
  last = failure = undefined
  try {
    const result = await runtime.prompt(JSON.parse(input.value).text)
    if (!last) last = { bridgeError: failure ?? { reason: result?.errorMessage ? classify(result.errorMessage) : 'missing_reply' } }
  } catch (error) {
    if (!init.diagnostics) throw error
    last = { bridgeError: failure ?? { reason: 'runtime_exception', type: error?.constructor?.name } }
  }
  if (last.bridgeError && !init.diagnostics) throw Error('EDEN: ' + last.bridgeError.reason)
  send(last)
  if (last.bridgeError) {
    process.exitCode = 1
    await lines.return?.()
    process.stdin.unref?.()
    break
  }
}
await runtime.dispose?.()
