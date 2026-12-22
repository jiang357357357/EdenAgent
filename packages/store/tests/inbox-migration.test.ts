import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { migrateDatabase, migrations } from '../src/migrations.ts'

test('inbox backfills old reminders once, retaining closure and excluding past chat completions', () => {
  const db = new DatabaseSync(':memory:')
  try {
    const previous = migrations.findIndex(sql => sql.includes('CREATE TABLE notification_inbox'))
    assert.ok(previous > 0)
    for (const sql of migrations.slice(0, previous)) db.exec(sql)
    db.exec(`PRAGMA user_version=${previous};
      INSERT INTO sessions VALUES('session','fixture','local','active',0,0);
      INSERT INTO events VALUES('prior','session',NULL,1,'turn.completed','{}',1);
      INSERT INTO desktop_reminders VALUES
        ('one','session',NULL,'closed','text','closed','{}','first',2,3,4),
        ('two','session',NULL,'pending','text','pending','{}','second',5,NULL,NULL);`)
    migrateDatabase(db)
    migrateDatabase(db)
    assert.deepEqual(db.prepare('SELECT source,read_at FROM notification_inbox ORDER BY seq').all()
      .map(row => [row.source,row.read_at]), [['one',4],['two',null]])
  } finally { db.close() }
})
