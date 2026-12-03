import { createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import type { AssistantMessage, AssistantMessageEvent, AssistantMessageEventStream, TextContent } from '@earendil-works/pi-ai'

const sentenceEnd = /(?:[。！？!?]+|\.(?=\s)|\r?\n)[”’」』）】"']*/u
const finishedSentence = /(?:[。！？!?\n][”’」』）】"']*\s*|\.[”’」』）】"']*\s+)$/u

function boundaryOffset(previous: string, delta: string): number | undefined {
  if (finishedSentence.test(previous.slice(-64)) || (previous.endsWith('.') && /^\s/u.test(delta))) return 0
  const match = sentenceEnd.exec(delta)
  return match ? match.index + match[0].length : undefined
}

function appendText(parts: Map<number, string>, event: Extract<AssistantMessageEvent, { type: 'text_delta' }>, stopAtBoundary: boolean): TextContent[] | undefined {
  const previous = parts.get(event.contentIndex) ?? ''
  const end = stopAtBoundary ? boundaryOffset(previous, event.delta) : undefined
  parts.set(event.contentIndex, previous + event.delta.slice(0, end))
  if (end !== undefined) return [...parts.values()].filter(Boolean).map(text => ({ type: 'text', text }))
}

/** End conversational sampling at a readable boundary and leave the turn signal live. */
export function steeredResponseStream(source: AssistantMessageEventStream, steering: AbortController, turn: AbortSignal,
  requested: () => boolean, settled: () => void, markSteered: (message: AssistantMessage) => void): AssistantMessageEventStream {
  const output = createAssistantMessageEventStream()
  const textParts = new Map<number, string>()
  let retained: TextContent[] | undefined
  void (async () => {
    for await (const event of source) {
      if (event.type !== 'done' && event.type !== 'error') {
        if (steering.signal.aborted) continue
        if (event.type === 'text_delta') retained = appendText(textParts, event, !turn.aborted && requested())
        if (retained) {
          steering.abort()
          continue
        }
        output.push(event)
        continue
      }
      settled()
      const previous = event.type === 'done' ? event.message : event.error
      const pendingTool = event.type === 'done' && requested() && previous.content.some(part => part.type === 'toolCall')
      if (turn.aborted || (!steering.signal.aborted && !pendingTool)) {
        output.push(event)
        output.end(previous)
        return
      }
      const message: AssistantMessage = { ...previous, stopReason: 'stop',
        content: retained ?? previous.content.filter(part => part.type === 'text') }
      delete message.errorMessage
      markSteered(message)
      output.push({ type: 'done', reason: 'stop', message })
      output.end(message)
      return
    }
  })()
  return output
}
