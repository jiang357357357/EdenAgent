import { groupRound } from './group-round.ts'
import { z } from 'zod'
import { inputRecoveryMethods } from './input-recovery.ts'
import { jsonValue } from './json.ts'
import { runtimeOriginSchema } from './runtime.ts'
import { sessionPurposeSchema, sessionSourceChannelSchema } from './session-classification.ts'
import { sessionCreateSchema, sessionListSchema, sessionIdSchema, sessionTitleSchema, sessionParticipantsSchema } from './rpc.ts'
import { eventListSchema, messageListSchema } from './rpc.ts'
import { replyTimerSnapshotSchema } from './session-timing.ts'
import { directorRunSchema } from './director.ts'

export const sessionSummarySchema = z.object({
  channelPeer: z.object({ accountId: z.string(), targetId: z.string(), name: z.string().optional(), avatarUrl: z.string().optional() }).optional(),
  id: z.string().uuid(), title: z.string(), titleSource: z.string(),
  projectId: z.string().uuid().optional(),
  projectRevision: z.string().regex(/^\d+$/).optional(),
  status: z.enum(['active', 'closed']), executionStatus: z.enum(['idle', 'busy']), runtimeOrigin: runtimeOriginSchema,
  activeTurnId: z.string().uuid().nullable().optional(),
  archived: z.boolean().default(false),
  pinned: z.boolean().default(false), pinUpdatedAt: z.number().int().nonnegative().default(0),
  purpose: sessionPurposeSchema.default('user_chat'), sourceChannel: sessionSourceChannelSchema.default('app'),
  participants: z.array(jsonValue), environment: jsonValue, groupAvatar: z.string().optional(),
  contextTokens: z.number().int().nonnegative().nullish(), tokenBreakdown: jsonValue.optional(),
  createdAt: z.number().int(), updatedAt: z.number().int(),
})
export type SessionSummary = z.infer<typeof sessionSummarySchema>
export const sessionEventSchema = z.object({
  id: z.string().uuid(), sessionId: z.string().uuid(), turnId: z.string().uuid().nullable(),
  seq: z.string().regex(/^[1-9]\d*$/), eventType: z.string(), payload: jsonValue, createdAt: z.number().int(),
})
export type SessionEvent = z.infer<typeof sessionEventSchema>
export const streamCompactionCapability = 'session-stream-compaction'
export const streamCompactedEvent = 'stream.compacted'
export const streamCompactedPayloadSchema = z.object({ firstSeq: sessionEventSchema.shape.seq }).strict()
const eventPageSchema = z.object({ items: z.array(sessionEventSchema), hasMore: z.boolean(), nextCursor: z.string().nullable() })
export const sessionRpcMethods = {
  ...inputRecoveryMethods,
  'session.create': { params: sessionCreateSchema, result: sessionSummarySchema },
  'session.list': { params: sessionListSchema, result: z.array(sessionSummarySchema) },
  'session.read': { params: sessionIdSchema, result: sessionSummarySchema },
  'session.group_round': { params: sessionIdSchema.extend({ number: z.number().int().positive().optional() }), result: groupRound.nullable() },
  'session.timing.read': { params: sessionIdSchema, result: replyTimerSnapshotSchema },
  'session.context': { params: sessionIdSchema, result: z.object({ requests: z.array(sessionEventSchema) }) },
  'session.rename': { params: sessionTitleSchema, result: sessionSummarySchema },
  'session.set_archived': { params: sessionIdSchema.extend({ archived: z.boolean() }), result: sessionSummarySchema },
  'session.set_pinned': { params: sessionIdSchema.extend({ pinned: z.boolean() }), result: sessionSummarySchema },
  'session.set_participants': { params: sessionParticipantsSchema, result: sessionSummarySchema },
  'event.list': { params: eventListSchema, result: eventPageSchema },
  'message.list': { params: messageListSchema, result: eventPageSchema.extend({ directorRuns: z.array(directorRunSchema).optional() }) },
  'message.delete': {
    params: z.object({ sessionId: z.string().uuid(), messageId: z.string().min(1).max(200), scope: z.enum(['message', 'reply']).optional() }).strict(),
    result: z.object({ sessionId: z.string().uuid(), messageId: z.string(), deleted: z.literal(true), messageIds: z.array(z.string()).optional() }),
  },
  'message.reply.read': {
    params: z.object({ sessionId: z.string().uuid(), messageId: z.string().min(1).max(200) }).strict(),
    result: z.object({ sessionId: z.string().uuid(), messageId: z.string(), messageIds: z.array(z.string()), text: z.string() }),
  },
} as const
