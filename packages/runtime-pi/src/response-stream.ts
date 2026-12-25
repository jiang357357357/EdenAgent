import { createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import type { AssistantMessageEvent, AssistantMessage, AssistantMessageEventStream, Model } from '@earendil-works/pi-ai'

export const outputLimitMessage = '已达到模型单次输出上限，本轮未完成。可发送“继续”接着执行。'

/** Persist every provider completion, including compaction, before the harness sees it. */
export function durableResponseStream(source: AssistantMessageEventStream, model: Model<'openai-completions'>,
  record: (message: AssistantMessage) => Promise<void>, failed: (error: unknown) => void,
  phase?: (stage: 'thinking' | 'output' | 'other') => Promise<void>): AssistantMessageEventStream {
  const output = createAssistantMessageEventStream()
  let last: AssistantMessage | undefined
  let active = 'waiting'
  void (async () => {
    try {
      for await (const event of source) {
        if ('partial' in event) last = event.partial
        const next = responsePhase(event, active)
        if (next && next !== active) {
          active = next
          await phase?.(next)
        }
        if (event.type === 'done' || event.type === 'error') {
          const message = event.type === 'done' ? event.message : event.error
          last = message
          await record(message)
          // Preserve the provider's length/usage in the record. Pi otherwise starts
          // another step for truncated tool calls, which can hide the interruption.
          if (message.stopReason === 'length') {
            const error: AssistantMessage = { ...message, stopReason: 'error', errorMessage: outputLimitMessage,
              content: message.content.filter(part => part.type !== 'toolCall') }
            output.push({ type: 'error', reason: 'error', error })
            output.end(error)
            return
          }
          output.push(event)
          output.end(message)
          return
        }
        output.push(event)
      }
      throw new Error('Provider stream ended without a terminal response')
    } catch (error) {
      failed(error)
      const message: AssistantMessage = { ...(last ?? { role: 'assistant', content: [], api: model.api, provider: model.provider, model: model.id,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, timestamp: Date.now() }),
        stopReason: 'error', errorMessage: 'Model response could not be durably recorded; inspect request recovery before continuing' }
      output.push({ type: 'error', reason: 'error', error: message })
      output.end(message)
    }
  })()
  return output
}

function responsePhase(event: AssistantMessageEvent, active: string) {
  return event.type === 'thinking_delta' && event.delta ? 'thinking'
    : event.type === 'text_delta' && event.delta ? 'output'
    : event.type === 'toolcall_start' || event.type === 'toolcall_delta'
      || (event.type === 'thinking_end' && active === 'thinking')
      || (event.type === 'text_end' && active === 'output') ? 'other' : undefined
}
