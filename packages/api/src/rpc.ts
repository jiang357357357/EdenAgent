import { z } from 'zod'
import { sessionEnvironmentSchema } from './environment.ts'
import { sessionPurposeSchema, sessionSourceChannelSchema } from './session-classification.ts'
import { jsonValue } from './json.ts'
import { runtimeOriginSchema } from './runtime.ts'
import { attachmentRefsSchema } from './attachments.ts'

export const protocolVersion = 3
export const websocketProtocol = 'eden-agent-rpc-v3'
export const tokenProtocolPrefix = 'eden-agent-token.'
const rpcRecoveryMethods = new Set([
  'turn.cancel', 'voice.tts.cancel', 'voice.call.close', 'subagent.cancel', 'agent.interrupt', 'plugin.ui.cancel',
  'permission.resolve', 'question.resolve', 'question.reject', 'media.resolve', 'sharedWorkspace.cancelDeployment',
])

export function isRpcRecoveryMethod(method: string): boolean {
  return rpcRecoveryMethods.has(method)
}

export const rpcRequestSchema = z.object({
  jsonrpc: z.literal('2.0'), id: z.union([z.string(), z.number().int(), z.null()]).optional(),
  method: z.string().min(1), params: jsonValue.optional().default({}),
}).strict()
export const initializeSchema = z.object({
  protocolVersion: z.literal(protocolVersion), runtimeOrigin: runtimeOriginSchema,
  clientName: z.string(), clientVersion: z.string(), capabilities: z.array(z.string()),
  coreToken: z.string().min(1).max(8192).optional(),
  workspaceId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  sessionId: z.string().uuid().optional(),
  eventMode: z.enum(['all', 'discovery', 'reminders', 'browser']).optional(),
  afterSeq: z.string().regex(/^\d+$/).max(20).optional(),
}).strict().refine(value => value.afterSeq === undefined || value.sessionId !== undefined,
  { message: 'A replay cursor requires a session channel' })
  .refine(value => value.sessionId === undefined || value.eventMode === undefined || value.eventMode === 'all',
    { message: 'This event mode requires a control connection' })
export const sessionIdSchema = z.object({ sessionId: z.string().uuid() }).strict()
export const sessionTitleSchema = sessionIdSchema.extend({ title: z.string().min(1).max(500) })
export const sessionCompactSchema = sessionIdSchema.extend({ instructions: z.string().max(10000).default('') })
export const turnQueueSchema = sessionIdSchema.extend({ text: z.string().trim().min(1).max(1_000_000) })
export const turnSteerSchema = turnQueueSchema.extend({ expectedTurnId: z.string().uuid().optional(), clientUserMessageId: z.string().uuid().optional() })
export const workspaceSwitchSchema = sessionIdSchema.extend({ path: z.string().min(1).max(4096) })
export const workspacePathSchema = sessionIdSchema.extend({ path: z.string().max(4096) }).strict()
// The transport accepts a character. The session owns the actor key used by its checkpoints.
// Local mode has a built-in character with the reserved key -1.
const characterKey = z.union([z.literal(-1), z.number().int().safe().positive(), z.string().trim().min(1).max(200)])
const participantProfile = z.object({
  character: z.object({ id: characterKey.nullish() }).nullish(),
}).nullish()

const newParticipant = jsonValue.transform((participant, ctx) => {
  if (!participant || typeof participant !== 'object' || Array.isArray(participant)) {
    ctx.addIssue({ code: 'custom', message: 'Invalid session participant' })
    return z.NEVER
  }
  if (['assistantId', 'assistantID', 'assistant_id', 'assistantName'].some(key => key in participant)) {
    ctx.addIssue({ code: 'custom', message: 'Use characterId for new session participants' })
    return z.NEVER
  }
  const key = characterKey.safeParse(participant.characterId)
  const profile = participantProfile.safeParse(participant.profile)
  if (!key.success || !profile.success) {
    ctx.addIssue({ code: 'custom', message: 'Invalid characterId or participant profile' })
    return z.NEVER
  }
  const id = key.data, profileId = profile.data?.character?.id
  if (profileId != null && String(profileId) !== String(id)) {
    ctx.addIssue({ code: 'custom', message: 'Participant profile does not match characterId' })
    return z.NEVER
  }
  return { ...participant, characterId: id, actorId: id }
})
const newRoster = z.array(newParticipant).max(32).refine(actors =>
  new Set(actors.map(actor => String(actor.actorId))).size === actors.length, 'Duplicate character in session')

const groupAvatar = z.string().max(32768).regex(/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/)
export const sessionParticipantsSchema = sessionIdSchema.extend({ participants: newRoster,
  title: z.string().trim().min(1).max(500).optional(), groupAvatar: groupAvatar.nullish() })
export const messageListSchema = sessionIdSchema.extend({ before: z.string().uuid().nullish(), limit: z.number().int().min(1).max(100).default(50) })
export const sessionCreateSchema = z.object({
  groupAvatar: groupAvatar.optional(),
  title: z.string().max(500).default('New conversation'), participants: newRoster.default([]),
  environment: sessionEnvironmentSchema.optional(),
  projectId: z.string().uuid().optional(),
}).strict()
export const sessionListSchema = z.object({ limit: z.number().int().min(1).max(1000).default(100), includeClosed: z.boolean().default(false),
  compactParticipants: z.boolean().optional(),
  offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  archived: z.boolean().optional(),
  includeBackground: z.boolean().default(false), purpose: sessionPurposeSchema.optional(), sourceChannel: sessionSourceChannelSchema.optional() }).strict()
export const turnStartSchema = z.object({
  sessionId: z.string().uuid(), text: z.string().max(1_000_000), attachments: attachmentRefsSchema.default([]),
  environment: sessionEnvironmentSchema.optional(), idempotencyKey: z.string().min(1).max(200).optional(),
}).strict().refine(value => Boolean(value.text.trim() || value.attachments.length), { message: 'Provide text or an attachment' })
export const eventListSchema = z.object({
  sessionId: z.string().uuid(), afterSeq: z.union([z.string().regex(/^\d+$/), z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)]).default(0),
  limit: z.number().int().min(1).max(1000).default(100),
}).strict()
