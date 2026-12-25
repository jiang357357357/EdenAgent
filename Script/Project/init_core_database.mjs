import { DatabaseSync } from 'node:sqlite'
import { closeSync, linkSync, openSync, unlinkSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import baseline from '../../Server/src/modules/accounts/core-schema.json' with { type: 'json' }
import { adoptBusinessSchema } from '../../Server/src/modules/accounts/business-schema.ts'

function initialize(db) {
  db.exec('PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE')
  for (const sql of baseline.ddl) db.exec(sql)
  if (tasks) tasks.initializeBrowserTasks(db)
  const migration = db.prepare('INSERT INTO django_migrations(app,name,applied) VALUES(?,?,?)')
  const now = new Date().toISOString().replace('T',' ').replace('Z','000')
  for (const [app,name] of baseline.migrations) migration.run(app,name,now)
  const type = db.prepare('INSERT INTO django_content_type(id,app_label,model) VALUES(?,?,?)')
  for (const row of baseline.types) type.run(...row)
  const permission = db.prepare('INSERT INTO auth_permission(id,name,content_type_id,codename) VALUES(?,?,?,?)')
  for (const row of baseline.permissions) permission.run(...row)
  adoptBusinessSchema(db)
  if (db.prepare('PRAGMA foreign_key_check').get() || db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
    throw new Error('新服务库完整性校验失败')
  db.exec('COMMIT')
}

const target = process.argv[2]
const integrated = process.argv.length === 4 && process.argv[3] === '--browser-tasks'
if ((!integrated && process.argv.length !== 3) || !target || !path.isAbsolute(target) || !/\.sqlite3$/i.test(target))
  throw new Error('请提供新服务库的绝对路径，扩展名为 .sqlite3')
const tasks = integrated ? await import('../../packages/store/src/browser-tasks.ts') : undefined
const temp = path.join(path.dirname(target),'.eden-init-'+randomUUID()+'.sqlite3')
closeSync(openSync(temp,'wx',0o600))
try {
  const db = new DatabaseSync(temp)
  try { initialize(db) } finally { db.close() }
  // Publish only a complete database. A concurrent creator or existing installation always wins.
  linkSync(temp,target)
} finally {
  unlinkSync(temp)
}
console.log('已创建空白服务库，尚未创建用户。')
