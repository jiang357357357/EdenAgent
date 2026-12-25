import { setImmediate as yieldTurn } from 'node:timers/promises'
import { generateSummaryWithUsage } from '@earendil-works/pi-agent-core'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { Usage } from '@earendil-works/pi-ai'
import type { DurableSessionStorage } from './durable-session.ts'
import type { RuntimeCallbacks, RuntimeModel } from './contracts.ts'
import type { createRuntimeModels } from './model-provider.ts'
import { contextSize } from './context-size.ts'
import { outputLimitMessage } from './response-stream.ts'
import { compactionSegments } from './compaction-segments.ts'
import { compactionKey, compactionPrefixes, restoreCompactionProgress, saveCompactionProgress } from './compaction-progress.ts'

function addUsage(previous: Usage | undefined, next: Usage): Usage {
  const cost = Object.fromEntries(Object.entries(next.cost).map(([key, value]) =>
    [key, value + (previous?.cost[key as keyof Usage['cost']] ?? 0)])) as Usage['cost']
  return { input: (previous?.input ?? 0) + next.input, output: (previous?.output ?? 0) + next.output,
    cacheRead: (previous?.cacheRead ?? 0) + next.cacheRead, cacheWrite: (previous?.cacheWrite ?? 0) + next.cacheWrite,
    totalTokens: (previous?.totalTokens ?? 0) + next.totalTokens, cost }
}

async function requestSummary(messages: AgentMessage[], provider: ReturnType<typeof createRuntimeModels>,
  maxTokens: number, signal: AbortSignal, instruction: string, previous?: string) {
  // Pi's summary API takes reserveTokens and allocates floor(0.8 * reserveTokens) to output.
  const result = await generateSummaryWithUsage(messages, provider.models, provider.model, Math.ceil(maxTokens / 0.8), signal,
    instruction, previous, 'off', { enabled: false, maxRetries: 0, baseDelayMs: 0 })
  if (!result.ok) {
    signal.throwIfAborted()
    if (result.error.message.endsWith(outputLimitMessage)) return undefined
    throw result.error
  }
  if (!result.value.text.trim()) throw new Error('压缩模型返回空摘要，已保留原始历史和压缩进度。')
  return result.value
}

/** Each accepted summary advances a durable cursor. The existing runtime request budget still bounds cost. */
export async function progressiveCompaction(storage: DurableSessionStorage, messages: AgentMessage[],
  provider: ReturnType<typeof createRuntimeModels>, model: RuntimeModel, signal: AbortSignal,
  instruction: string, callbacks: Pick<RuntimeCallbacks, 'event'>, summaryBudget = 8192,
  progress?: { processed: number; total: number }) {
  const budget = model.contextWindow - model.maxTokens - 2048 - contextSize(instruction)
  if (budget <= 0 || summaryBudget <= 0) throw new Error('模型窗口不足以容纳压缩请求。')
  const segments = compactionSegments(messages, Math.floor(budget / 2))
  if (!segments.length) throw new Error('没有可压缩的对话内容。')
  const ceiling = Math.max(1, Math.min(model.maxTokens, 16384, Math.floor(summaryBudget), Math.floor(budget / 2)))
  const key = compactionKey({ provider: model.provider, model: model.id, budget, instruction })
  const prefixes = compactionPrefixes(segments)
  const restored = await restoreCompactionProgress(storage, key, prefixes)
  let completed = restored?.completed ?? 0, summary = restored?.summary, usage = restored?.usage
  let requests = 0
  if (progress) Object.assign(progress, { processed: completed, total: segments.length })
  const exhausted = () => new Error('历史摘要达到输出上限，未采用截断的摘要。原始历史已保留。')
  let batchLimit = segments.length
  let learnedLimit = 0
  await callbacks.event('compaction_progress', { processed: completed, total: segments.length, resumed: completed > 0, requests })
  while (completed < segments.length) {
    signal.throwIfAborted()
    let end = completed, size = contextSize(summary)
    const batch: AgentMessage[] = []
    while (end < segments.length && batch.length < batchLimit && size + contextSize([segments[end]]) <= budget) {
      const message = segments[end++]!
      batch.push(message); size += contextSize([message])
    }
    if (!batch.length) throw new Error('历史消息与摘要超过压缩容量，已保留原始历史和压缩进度。')
    let limit = Math.min(ceiling, Math.max(learnedLimit, 2048, Math.min(8192, Math.ceil(size / 8))))
    let result
    for (let retry = 0; ; retry++) {
      signal.throwIfAborted()
      requests++
      result = await requestSummary(batch, provider, limit, signal, instruction, summary)
      if (result) break
      if (retry >= 4) throw exhausted()
      if (limit < ceiling && retry < 2) {
        limit = Math.min(ceiling, limit * 2)
        learnedLimit = limit
      } else if (batch.length > 1) {
        // Only the accepted prefix may advance the cursor. Keep the remaining segments for the next batch.
        batchLimit = batch.length = Math.ceil(batch.length / 2)
        end = completed + batch.length
      } else if (limit < ceiling) limit = ceiling
      else throw exhausted()
    }
    summary = result.text; usage = addUsage(usage, result.usage)
    await saveCompactionProgress(storage, { key, completed: end, prefix: prefixes[end]!, summary, usage })
    completed = end
    if (progress) progress.processed = completed
    await callbacks.event('compaction_progress', { processed: completed, total: segments.length, resumed: Boolean(restored), requests })
    if (requests % 32 === 0) await yieldTurn(undefined, { signal })
  }
  if (contextSize(summary) > summaryBudget) {
    const result = await requestSummary([{ role: 'user', content: summary!, timestamp: 0 }], provider, ceiling, signal,
      instruction + ' 请进一步精简，仅保留决定、关键事实和未完成任务。')
    if (!result) throw exhausted()
    summary = result.text; usage = addUsage(usage, result.usage)
    if (contextSize(summary) > summaryBudget) throw new Error('摘要仍超过当前可用空间，原始历史和压缩进度已保留。')
    await saveCompactionProgress(storage, { key, completed, prefix: prefixes[completed]!, summary, usage })
  }
  signal.throwIfAborted()
  return { summary: summary!, usage: usage! }
}
