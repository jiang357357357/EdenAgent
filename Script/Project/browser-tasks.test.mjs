import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build } from 'esbuild'
import { coreDatabase, hasCoreTasks, importBrowserTasks, openOsDatabase } from '@eden/store'
import { SemanticMemos } from '../../Server/src/modules/os/semantic-memos.ts'

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'eden-browser-tasks-'))
  t.after(() => rmSync(root, { recursive:true, force:true }))
  return root
}

test('failed task import rolls back schema and marker, then retries without data loss', t => {
  const root = fixture(t), legacy = path.join(root,'tasks.db')
  const source = openOsDatabase(legacy)
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('CREATE TABLE django_migrations(app TEXT,name TEXT)')
    source.exec("INSERT INTO semantic_tasks(title,subject_type,subject_id) VALUES('private','user','other')")
    const memos = new SemanticMemos(source)
    assert.equal(memos.read(1),undefined)
    assert.equal(memos.complete(1),undefined)
    assert.equal(memos.delete(1),false)
    source.exec('CREATE TABLE unmapped(value TEXT)')
    assert.throws(() => importBrowserTasks(db,legacy),/未知结构/)
    source.exec('DROP TABLE unmapped')
    // A malformed record fails after the destination schema has been created.
    source.exec('ALTER TABLE semantic_tasks RENAME COLUMN title TO previous_title')
    source.exec('ALTER TABLE semantic_tasks ADD COLUMN title TEXT')
    source.exec('ALTER TABLE semantic_tasks DROP COLUMN previous_title')
    assert.throws(() => importBrowserTasks(db,legacy),/NOT NULL/)
    assert.equal(hasCoreTasks(db),false)
    assert.equal(db.isTransaction,false)
    source.exec("UPDATE semantic_tasks SET title='preserved'")
    importBrowserTasks(db,legacy)
    assert.equal(hasCoreTasks(db),true)
    assert.equal(db.prepare('SELECT title FROM semantic_tasks').get().title,'preserved')
    assert.throws(() => importBrowserTasks(db,legacy),/同时存在/)
    db.exec('UPDATE eden_browser_task_store SET version=2')
    assert.throws(() => hasCoreTasks(db),/不支持/)
  } finally { source.close(); db.close() }
})

test('bundled portable initialization selects integrated tasks only for fresh standard paths', async t => {
  const base = fixture(t)
  const bundle = path.join(base,'init-service-db.mjs')
  await build({ entryPoints:[fileURLToPath(new URL('./init_core_database.mjs',import.meta.url))],
    bundle:true, platform:'node', target:'node22', format:'esm', outfile:bundle })
  const env = { ...process.env }
  for (const key of ['MONOS_NAME','EDEN_AGENT_OS_ROOT','EDEN_AGENT_CORE_SQLITE']) delete env[key]
  for (const mode of ['fresh','legacy','custom']) {
    const root = path.join(base,mode)
    for (const dir of ['scripts','runtime/agent/server','Config/Os']) mkdirSync(path.join(root,dir),{recursive:true})
    for (const anchor of ['.monconfig','.monworkspace']) writeFileSync(path.join(root,anchor),'{}')
    const name = mode === 'custom' ? 'custom.sqlite3' : '../../Data/Os/DB/SQLite/monos_db.sqlite3'
    writeFileSync(path.join(root,'Config/Os/.monconfig'),'[database]\nNAME='+name+'\n')
    if (mode === 'legacy') openOsDatabase(path.resolve(root,'Config/Os',name)).close()
    copyFileSync(bundle,path.join(root,'runtime/agent/server/init-service-db.mjs'))
    const script = path.join(root,'scripts/initialize-service.mjs')
    copyFileSync(new URL('../../../Script/portable/initialize-service.mjs',import.meta.url),script)
    for (let i=0;i<2;i++) execFileSync(process.execPath,[script],{env,windowsHide:true})
    const db = new DatabaseSync(coreDatabase(root),{readOnly:true})
    try { assert.equal(hasCoreTasks(db),mode === 'fresh') } finally { db.close() }
  }
})
