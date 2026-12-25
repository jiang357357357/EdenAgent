import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

test('business database adoption is transactional, idempotent and refuses incompatible versions', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'eden-business-'))
  t.after(() => rmSync(root, {recursive:true, force:true}))
  const file = path.join(root, 'service.sqlite3')
  function run(script, ...args) {
    return spawnSync(process.execPath, [path.join(import.meta.dirname, script), ...args, file],
      {encoding:'utf8', windowsHide:true})
  }
  function inspect(sql='') {
    const db = new DatabaseSync(file)
    try {
      if (sql) db.exec(sql)
      return ['application_id','user_version'].map(key => db.prepare('PRAGMA '+key).get()[key])
    } finally { db.close() }
  }
  const created = run('init_core_database.mjs')
  assert.equal(created.status, 0, created.stderr)
  const current = [0x4544454e,1]
  assert.deepEqual(inspect(),current)
  const legacy = 'PRAGMA application_id=0; PRAGMA user_version=0'
  inspect(legacy)
  const upgrade = () => run('upgrade_core_database.mjs','--offline')
  for (let i=0;i<2;i++) {
    const result=upgrade()
    assert.equal(result.status,0,result.stderr)
    assert.deepEqual(inspect(),current)
  }
  for (const sql of ['PRAGMA user_version=2','PRAGMA application_id=42; PRAGMA user_version=1',
    legacy+'; DELETE FROM django_migrations WHERE id=(SELECT min(id) FROM django_migrations)']) {
    const before=inspect(sql)
    assert.equal(upgrade().status,1)
    assert.deepEqual(inspect(),before)
  }
})
