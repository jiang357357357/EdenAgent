import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { JsonValue } from '@eden/api'
import { z } from 'zod'

export const eventContentFormat = 'eden.request.content.v1'
const referenceSchema = z.object({ path: z.array(z.union([z.string(), z.number().int().nonnegative().safe()])).min(1), hash: z.string().regex(/^[a-f0-9]{64}$/) })
type Container = Record<string | number, JsonValue>

function container(value: JsonValue): Container {
  if (!value || typeof value !== 'object') throw new Error('Invalid event content path')
  return value as Container
}

function replaceReference(result: JsonValue, path: (string | number)[], value: JsonValue): void {
  let target = result
  for (const key of path.slice(0, -1)) {
    const parent = container(target)
    if (!Object.hasOwn(parent, key)) throw new Error('Invalid event content path')
    target = parent[key]!
  }
  const parent = container(target), key = path.at(-1)!
  if (!Object.hasOwn(parent, key) || parent[key] !== null) throw new Error('Invalid event content placeholder')
  Object.defineProperty(parent, key, { value, enumerable: true, writable: true, configurable: true })
}

export function eventContentHash(json: string): string { return createHash('sha256').update(json).digest('hex') }

/** Resolve references before sending an event or rebuilding the runtime or tool history. */
export function restoreEventContent(database: DatabaseSync, payload: JsonValue): JsonValue {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !payload.requestStorage || typeof payload.requestStorage !== 'object' || Array.isArray(payload.requestStorage)) return payload
  const { requestStorage: storage, ...rest } = payload
  if (storage.format !== eventContentFormat || !Array.isArray(storage.references)) throw new Error('Unsupported event content format')
  const result = structuredClone(rest)
  const lookup = database.prepare('SELECT content_json FROM request_contents WHERE hash=?')
  for (const raw of storage.references) {
    const { path, hash } = referenceSchema.parse(raw)
    const row = lookup.get(hash)
    if (typeof row?.content_json !== 'string' || eventContentHash(row.content_json) !== hash) throw new Error('Missing or corrupt request content')
    replaceReference(result, path, JSON.parse(row.content_json))
  }
  return result
}
