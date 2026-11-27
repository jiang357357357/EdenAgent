import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { migrateDatabase, migrations } from '../src/migrations.ts'

test('question tool binding upgrade preserves old decisions and does not invent their call identities', () => {
  const database = new DatabaseSync(':memory:')
  try {
    const before = migrations.findIndex(sql => sql.includes('ALTER TABLE question_requests ADD COLUMN tool_call_id'))
    assert.ok(before > 0)
    for (const sql of migrations.slice(0, before)) database.exec(sql)
    database.exec(`PRAGMA user_version=${before}`)
    database.exec("INSERT INTO sessions(id,title,origin,status,created_at,updated_at) VALUES('session','Existing decision','local','active',1,1)")
    const payload = JSON.stringify([{ header: '旧问题', question: '继续吗？', options: [] }])
    database.prepare('INSERT INTO question_requests VALUES(?,?,?,?,?,?,?,?)').run('old', 'session', 'turn', 'pending', payload, null, 1, null)
    const original = database.prepare('SELECT * FROM question_requests WHERE id=?').get('old')!
    migrateDatabase(database)
    const { tool_call_id, ...preserved } = database.prepare('SELECT * FROM question_requests WHERE id=?').get('old')!
    assert.deepEqual(preserved, { ...original })
    assert.equal(tool_call_id, null)
    database.prepare('UPDATE question_requests SET tool_call_id=? WHERE id=?').run('real-call', 'old')
    migrateDatabase(database)
    assert.equal(database.prepare('SELECT tool_call_id FROM question_requests WHERE id=?').get('old')!.tool_call_id, 'real-call')
  } finally { database.close() }
})
