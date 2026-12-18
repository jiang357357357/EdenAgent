import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { migrations, migrateDatabase } from '../src/migrations.ts'

test('upgrade preserves legacy checkpoint and diary owners without rewriting historical events', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const version = migrations.findIndex(sql => sql.includes('RENAME COLUMN assistant_id TO actor_id'))
  assert.ok(version > 0)
  for (const sql of migrations.slice(0, version)) db.exec(sql)
  db.exec('PRAGMA user_version=' + version)
  db.exec("INSERT INTO sessions VALUES('s','legacy','mon','active',1,1)")
  db.exec("INSERT INTO actor_checkpoints VALUES('s','7','{}',1)")
  const raw = JSON.stringify({ actor: { assistantID: 7 } })
  db.prepare("INSERT INTO events VALUES('e','s',NULL,1,'model.request',?,1)").run(raw)
  migrateDatabase(db)
  migrateDatabase(db)
  assert.equal(db.prepare('SELECT actor_id FROM actor_checkpoints').get()?.actor_id, '7')
  assert.ok(db.prepare('PRAGMA table_info(self_awake_diaries)').all().some(row => row.name === 'actor_id'))
  assert.equal(db.prepare('SELECT payload_json FROM events').get()?.payload_json, raw)
  db.prepare("INSERT INTO events VALUES('f','s',NULL,2,'model.request',?,2)").run(JSON.stringify({ actor: { actorId: 7 } }))
  assert.deepEqual(db.prepare('SELECT actor_key,seq FROM session_model_request_heads').all().map(row => [row.actor_key, row.seq]), [['7', 2]])
  db.exec("DELETE FROM events WHERE id='f'")
  assert.equal(db.prepare("SELECT seq FROM session_model_request_heads WHERE actor_key='7'").get()?.seq, 1)
})
