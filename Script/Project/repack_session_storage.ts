import { chmodSync, existsSync, linkSync, mkdtempSync, rmdirSync, statSync, unlinkSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { DurableEvent, JsonValue } from '@eden/api'
import { EdenDatabase } from '@eden/store'
import { CheckpointStorage } from '../../Server/src/modules/sessions/checkpoint-storage.ts'
import { recoverActorConfidence } from '../../Server/src/modules/sessions/history/actor-confidence-recovery.ts'
import { RequestPersistence } from '../../Server/src/modules/sessions/request-persistence.ts'
import { StreamPersistence } from '../../Server/src/modules/sessions/stream-persistence.ts'

function snapshot(source: string, temporary: string): 'mon' | 'local' {
  const database = new DatabaseSync(source, { readOnly: true })
  try {
    const origin = database.prepare("SELECT value FROM realm_meta WHERE key='origin'").get()?.value
    if (origin !== 'mon' && origin !== 'local') throw new Error('Source is not an Eden Agent database')
    database.prepare('VACUUM INTO ?').run(temporary)
    return origin
  } finally { database.close() }
}

function repackEvents(database: EdenDatabase, sessionId: string): number {
  const db = database.connection
  const requests = new RequestPersistence(database)
  let stream = new StreamPersistence()
  let turn: string | null = null
  let cursor = 0n, updated = 0
  const page = db.prepare('SELECT id,seq,turn_id,kind,payload_json,created_at FROM events WHERE session_id=? AND seq>? ORDER BY seq LIMIT 16')
  page.setReadBigInts(true)
  const update = db.prepare('UPDATE events SET payload_json=? WHERE session_id=? AND seq=?')
  for (;;) {
    const rows = page.all(sessionId, cursor)
    if (!rows.length) return updated
    database.transaction(() => {
      for (const row of rows) {
        cursor = row.seq as bigint
        const event: DurableEvent = { id: String(row.id), sessionId, seq: String(cursor), turnId: row.turn_id as string | null,
          kind: String(row.kind), createdAt: Number(row.created_at), payload: JSON.parse(String(row.payload_json)) as JsonValue }
        if (event.turnId && event.turnId !== turn) { turn = event.turnId; stream = new StreamPersistence() }
        const payload = event.payload
        const maybeStream = event.kind === 'agent.message_update' && payload && typeof payload === 'object'
          && !Array.isArray(payload) && typeof payload.messageId === 'string' && !Object.hasOwn(payload, 'messageStorage')
        const encoded = requests.encode(event.kind, maybeStream ? stream.encode(event) : payload)
        stream.committed(event)
        if (encoded === payload) continue
        update.run(JSON.stringify(encoded), sessionId, cursor)
        updated++
      }
    })
  }
}

function repackCheckpoints(database: EdenDatabase, sessionId: string, repairConfidence: boolean) {
  const db = database.connection
  const storage = new CheckpointStorage(database)
  const main = db.prepare('SELECT checkpoint_json,updated_at FROM runtime_checkpoints WHERE session_id=?').get(sessionId)
  const actors = db.prepare('SELECT assistant_id FROM actor_checkpoints WHERE session_id=?').all(sessionId)
  const readActor = db.prepare('SELECT checkpoint_json,updated_at FROM actor_checkpoints WHERE session_id=? AND assistant_id=?')
  let repaired = 0
  const write = (row: NonNullable<typeof main>, actorId?: string) => database.transaction(() => {
    const original = storage.decode(sessionId, String(row.checkpoint_json), actorId)
    const checkpoint = repairConfidence ? recoverActorConfidence(database, original, actorId) : original
    if (checkpoint !== original) repaired++
    storage.write(checkpoint, actorId, Number(row.updated_at))
  })
  if (main) write(main)
  for (const row of actors) write(readActor.get(sessionId, row.assistant_id!)!, String(row.assistant_id))
  return { checkpoints: Number(Boolean(main)) + actors.length, repaired }
}

/** Export to a new database file. Blob paths remain relative to the original account storage. */
export function repackSessionStorage(source: string, destination: string, repairConfidence = false) {
  const target = path.resolve(destination)
  if (existsSync(target)) throw new Error('Destination already exists')
  const staging = mkdtempSync(path.join(path.dirname(target), '.eden-storage-'))
  const work = path.join(staging, 'working.db'), output = path.join(staging, 'compacted.db')
  try {
    const origin = snapshot(source, work)
    const database = new EdenDatabase(work, origin)
    let rewrittenEvents = 0, checkpoints = 0, repairedCheckpoints = 0
    try {
      const db = database.connection
      for (const row of db.prepare('SELECT id FROM sessions ORDER BY id').all()) {
        const sessionId = String(row.id)
        rewrittenEvents += repackEvents(database, sessionId)
        const result = repackCheckpoints(database, sessionId, repairConfidence)
        checkpoints += result.checkpoints
        repairedCheckpoints += result.repaired
      }
      db.prepare('VACUUM INTO ?').run(output)
    } finally { database.close() }
    const checked = new DatabaseSync(output, { readOnly: true })
    try {
      if (checked.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new Error('Compacted database failed SQLite integrity check')
    } finally { checked.close() }
    if (process.platform !== 'win32') chmodSync(output, 0o600)
    linkSync(output, target)
    return { destination: target, rewrittenEvents, checkpoints, repairedCheckpoints,
      sourceBytes: statSync(source).size, outputBytes: statSync(target).size }
  } finally {
    for (const file of [work, output]) for (const suffix of ['', '-wal', '-shm', '-journal']) {
      if (existsSync(file + suffix)) unlinkSync(file + suffix)
    }
    rmdirSync(staging)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [source, destination, repair, ...extra] = process.argv.slice(2)
  if (!source || !destination || extra.length || (repair !== undefined && repair !== '--repair-actor-confidence'))
    throw new Error('Usage: node --import tsx Script/Project/repack_session_storage.ts <source.db> <new.db> [--repair-actor-confidence]')
  console.log(JSON.stringify(repackSessionStorage(source, destination, repair === '--repair-actor-confidence')))
}
