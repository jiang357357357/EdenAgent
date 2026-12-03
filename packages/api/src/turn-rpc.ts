import { z } from 'zod'
import { sessionIdSchema, sessionCompactSchema, turnStartSchema, turnQueueSchema, turnSteerSchema } from './rpc.ts'
export const acceptedInputSchema = z.object({ sessionId: z.string().uuid(), turnId: z.string().uuid(), inputId: z.string().uuid(), state: z.string() })
export const turnRpcMethods = {
  ping: { params: z.object({}).strict(), result: z.object({ pong: z.literal(true) }) },
  'session.close': { params: sessionIdSchema, result: z.object({ sessionId: z.string().uuid(), closed: z.literal(true) }) },
  'session.delete': { params: sessionIdSchema, result: z.object({ sessionId: z.string().uuid(), deleted: z.literal(true) }) },
  'session.compact': { params: sessionCompactSchema, result: acceptedInputSchema },
  'turn.start': { params: turnStartSchema, result: acceptedInputSchema },
  'turn.cancel': { params: sessionIdSchema, result: z.object({ sessionId: z.string().uuid(), cancellationRequested: z.boolean() }) },
  'turn.steer': { params: turnSteerSchema, result: acceptedInputSchema },
  'turn.follow_up': { params: turnQueueSchema, result: acceptedInputSchema },
  'turn.queue.list': { params: sessionIdSchema, result: z.object({ activeTurnId: z.string().uuid().nullable(), items: z.array(z.object({
    inputId: z.string().uuid(), text: z.string(), immediate: z.boolean(), scheduled: z.boolean(),
  })) }) },
  'turn.queue.send_now': { params: sessionIdSchema.extend({ inputId: z.string().uuid(), expectedTurnId: z.string().uuid() }),
    result: acceptedInputSchema },
  'turn.queue.remove': { params: sessionIdSchema.extend({ inputId: z.string().uuid() }),
    result: z.object({ removed: z.boolean() }) },
} as const
