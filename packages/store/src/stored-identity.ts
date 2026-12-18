import type { JsonValue } from '@eden/api'

// Only host-owned fields. Never descend into user content, tool arguments, environment or credentials.
// A legacy actor key must never be interpreted as a Core character ID.
const aliases = Object.entries({
  assistantId: 'actorId', assistantID: 'actorId', assistantName: 'actorName',
  leadAssistantID: 'leadActorId', toolOwnerAssistantID: 'toolOwnerActorId',
  participantAssistantIDs: 'participantActorIds', sourceAssistantId: 'sourceActorId',
})
const containers = ['actor', 'speaker', 'participant', 'participants', 'actors', 'companion', 'author',
  'execution', 'beat', 'beats', 'plan', 'run', 'recentConversation', 'entries', 'retainedTail']

function decode(value: JsonValue | undefined): void {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) { value.forEach(decode); return }
  normalizeFields(value)
  for (const key of containers) decode(value[key])
  const metadata = value.metadata
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    decode(metadata.participants)
    decode(metadata.companion)
    decode(metadata.author)
  }
  const message = value.message
  if (message && typeof message === 'object' && !Array.isArray(message)) decode(message.speaker)
}

export function parseStoredIdentity(json: string): JsonValue {
  const value = JSON.parse(json) as JsonValue
  if (json.includes('assistantId') || json.includes('assistantID') || json.includes('assistantName')
    || json.includes('AssistantID') || json.includes('AssistantId')) decode(value)
  return value
}

function normalizeFields(value: Record<string, JsonValue>) {
  for (const [old, key] of aliases) {
    if (!Object.hasOwn(value, old)) continue
    const id = value[old]!
    if (value[key] != null && id != null && String(value[key]) !== String(id))
      throw new Error('Conflicting stored actor identity')
    value[key] ??= id
    delete value[old]
  }
}

/** History filters and event-head triggers must group both generations identically. */
export function storedActorSql(payload: string) {
  return `COALESCE(json_extract(${payload},'$.actor.actorId'),json_extract(${payload},'$.actor.assistantID'),json_extract(${payload},'$.actor.assistantId'))`
}
