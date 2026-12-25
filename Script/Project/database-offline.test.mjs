import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { migrations } from '@eden/store/testing'
import { databaseSchemaVersion } from '@eden/store'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { EdenDatabase, coreDatabase, realmDirectory, agentDatabase, openOsDatabase } from '@eden/store'
import { accountKey } from '../../Server/src/modules/accounts/context.ts'
import { SemanticMemos } from '../../Server/src/modules/os/semantic-memos.ts'
import { IdentityStore } from '../../Server/src/modules/accounts/identity-store.ts'
import { OsTools } from '../../Server/src/modules/os/tools.ts'
import { osFixture } from '../../Server/tests/helpers/os-config.ts'
import { acquireProcessLock } from '../../Server/src/foundation/process-lock.ts'
import { offline } from './database-offline.mjs'

for (const layout of ['source','portable']) test('offline database lifecycle ' + layout, async t => {
  const base = mkdtempSync(path.join(tmpdir(), 'eden-db-test-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const root = path.join(base, 'root'), snapshot = path.join(base, 'snapshot')
  const core = coreDatabase(root), realms = realmDirectory(root, layout)
  mkdirSync(path.dirname(core), { recursive: true })
  execFileSync(process.execPath, [fileURLToPath(new URL('./init_core_database.mjs', import.meta.url)), core])
  assert.throws(() => openOsDatabase(core), /身份不匹配/)
  const os = new SemanticMemos(path.join(root, 'Data/Os/DB/SQLite/monos_db.sqlite3'))
  os.create({ title:'旧提醒', metadata:{ due_notified_at:'retained' }, context:{ channel:'browser' } })
  os.delete(os.create({ title:'已删除' }).id)
  os.close()
  mkdirSync(path.join(realms,'local'), { recursive: true })
  const local = new DatabaseSync(agentDatabase(path.join(realms, 'local')))
  for (const sql of migrations.slice(0,127)) local.exec(sql)
  local.exec("PRAGMA user_version=127; INSERT INTO realm_meta VALUES('origin','local'),('sample','retained')")
  local.close()
  const userId = '123', coreBaseUrl = 'http://localhost:40011', key = accountKey(coreBaseUrl, userId)
  const directory = createHash('sha256').update(key).digest('hex')
  const account = path.join(realms,'mon/accounts', directory)
  const db = new EdenDatabase(agentDatabase(path.join(account,'storage')), 'mon')
  db.connection.prepare("INSERT INTO realm_meta VALUES('account_key',?)").run(key)
  db.close()
  const meta = path.join(account,'account.json')
  writeFileSync(meta, JSON.stringify({ key, coreBaseUrl, userId }))
  const release = acquireProcessLock(path.join(realms,'mon'))
  try { await assert.rejects(offline('snapshot',layout,root,snapshot), /locked/) } finally { release() }
  assert.equal(existsSync(snapshot), false)
  assert.equal((await offline('audit',layout,root)).files.length,5)
  await offline('snapshot',layout,root,snapshot)
  await assert.rejects(offline('snapshot',layout,root,snapshot), /EEXIST/)
  for (const action of ['restore','upgrade-copy']) {
    const out = path.join(base, action)
    await offline(action,layout,snapshot,out)
    const copy = new DatabaseSync(agentDatabase(path.join(realmDirectory(out,layout),'local')), { readOnly: true })
    try {
      assert.equal(copy.prepare("SELECT value FROM realm_meta WHERE key='sample'").get().value,'retained')
      assert.equal(copy.prepare('PRAGMA user_version').get().user_version, action === 'restore' ? 127 : databaseSchemaVersion)
    }
    finally { copy.close() }
  }
  const merged = path.join(base,'merged'), repeated = path.join(base,'repeated')
  assert.equal((await offline('consolidate-copy',layout,snapshot,merged)).files.length,4)
  await offline('consolidate-copy',layout,merged,repeated)
  const identityStore = new IdentityStore(coreBaseUrl, coreDatabase(repeated))
  const config = { ...osFixture(repeated), identityStore, databasePath:path.join(repeated,'Data/Os/DB/SQLite/monos_db.sqlite3') }
  const tools = new OsTools(config)
  try {
    const list = await tools.call('memo_list',{})
    assert.equal(list.data.length,1)
    assert.equal(list.data[0].title,'旧提醒')
    assert.equal((await tools.call('memo_create',{title:'新任务'})).data.id,3)
    assert.equal((await tools.call('memo_complete',{task_id:1})).data.status,'completed')
    identityStore.readOnly(db => {
      const row = db.prepare('SELECT metadata,context FROM semantic_tasks WHERE id=1').get()
      assert.equal(JSON.parse(row.metadata).due_notified_at,'retained')
      assert.equal(JSON.parse(row.context).channel,'browser')
      assert.equal(db.prepare('SELECT count(*) AS n FROM user_memo').get().n,0)
    })
    assert.equal(existsSync(config.databasePath),false)
    assert.throws(() => new OsTools({ ...config, databasePath:path.join(root,'Data/Os/DB/SQLite/monos_db.sqlite3') }), /同时存在/)
  } finally { await tools.close() }
  appendFileSync(coreDatabase(snapshot),'bad')
  await assert.rejects(offline('restore',layout,snapshot,path.join(base,'corrupt')), /快照校验失败/)
  assert.equal(existsSync(path.join(base,'corrupt')),false)
  writeFileSync(meta, JSON.stringify({ key, coreBaseUrl, userId:'999' }))
  await assert.rejects(offline('audit',layout,root), /账号目录身份不匹配/)
})
