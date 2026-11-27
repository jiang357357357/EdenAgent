import { z } from 'zod'
import { sessionEnvironmentSchema } from './environment.ts'

export const voiceCallKeySchema = z.object({ sessionId: z.string().uuid(), callId: z.string().uuid() }).strict()
export const voiceCallOpenSchema = voiceCallKeySchema.extend({ awaitAnswer: z.literal(true).optional() })
export const voiceCallAnswerSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('ringing') }).strict(),
  z.object({ state: z.literal('answered'), text: z.string().min(1), eventId: z.string().uuid(), messageId: z.string().uuid(),
    configId: z.number().int().nonnegative() }).strict(),
  z.object({ state: z.literal('failed'), error: z.string() }).strict(),
])
export type VoiceCallAnswer = z.infer<typeof voiceCallAnswerSchema>
export const voiceCallTurnSchema = z.object({ callId: z.string().uuid(), requestId: z.string().uuid() }).strict()
export type VoiceCallTurn = z.infer<typeof voiceCallTurnSchema>
export const voiceCallSubmitSchema = voiceCallKeySchema.extend({
  requestId: voiceCallTurnSchema.shape.requestId, text: z.string().trim().min(1).max(32_000), environment: sessionEnvironmentSchema.optional(),
})
