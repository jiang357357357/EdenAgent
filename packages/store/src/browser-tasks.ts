import type { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { taskSchema } from './os-database.ts'

const columns = 'id,title,description,initiator_type,initiator_id,subject_type,subject_id,object_type,object_id,' +
  'status,priority,progress,scope,intent,created_at,updated_at,due_at,completed_at,context,metadata'

export function initializeBrowserTasks(db: DatabaseSync) {
  if (!db.isTransaction) throw Error('浏览器任务建表需要外层事务')
  db.exec(taskSchema)
  db.exec(`CREATE TABLE eden_browser_task_store(version INTEGER PRIMARY KEY);
    INSERT INTO eden_browser_task_store VALUES(1)`)
  hasCoreTasks(db)
}

/** Never infer ownership from the existence of a same-named legacy table. */
export function hasCoreTasks(db: DatabaseSync) {
  const objects = db.prepare("SELECT name,type FROM sqlite_schema WHERE name IN ('semantic_tasks','eden_browser_task_store')").all()
  if (!objects.length) return false
  if (objects.length !== 2 || objects.some(row => row.type !== 'table'))
    throw Error('浏览器任务表与迁移标记不匹配')
  const rows = db.prepare('SELECT version FROM eden_browser_task_store').all()
  if (rows.length !== 1 || rows[0]?.version !== 1) throw Error('不支持的浏览器任务库版本')
  db.prepare('SELECT ' + columns + ' FROM semantic_tasks LIMIT 0').all()
  return true
}

function validateSource(db: DatabaseSync) {
  const objects = db.prepare("SELECT name,type FROM oldtasks.sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all()
  if (!objects.some(row => row.type === 'table' && row.name === 'semantic_tasks') ||
    objects.some(row => row.type !== 'index' && row.name !== 'semantic_tasks'))
    throw Error('旧任务库含未知结构，无法安全合并')
  const fields = db.prepare("PRAGMA oldtasks.table_xinfo('semantic_tasks')").all()
  if (fields.length !== columns.split(',').length || fields.some(row => row.hidden !== 0 || !columns.split(',').includes(String(row.name))))
    throw Error('旧任务库字段不匹配')
  if (db.prepare('PRAGMA oldtasks.integrity_check').get()?.integrity_check !== 'ok' ||
      db.prepare('PRAGMA oldtasks.foreign_key_check').get()) throw Error('旧任务库完整性校验失败')
}

/** Offline, private Core copy only. The attached snapshot is never written. */
export function importBrowserTasks(db: DatabaseSync, legacy?: string) {
  db.exec('PRAGMA trusted_schema=OFF')
  db.prepare('SELECT app,name FROM django_migrations LIMIT 0').all()
  if (hasCoreTasks(db)) {
    if (legacy) throw Error('业务库与独立任务库同时存在，拒绝覆盖')
    return
  }
  if (!legacy) throw Error('缺少旧任务库，无法确认迁移来源')
  db.prepare('ATTACH DATABASE ? AS oldtasks').run(pathToFileURL(legacy).href + '?mode=ro')
  try {
    db.exec('BEGIN')
    validateSource(db)
    initializeBrowserTasks(db)
    db.exec('INSERT INTO main.semantic_tasks (' + columns + ') SELECT ' + columns + ' FROM oldtasks.semantic_tasks')
    // Preserve deleted IDs above MAX(id), including an entirely empty task list.
    db.exec(`DELETE FROM main.sqlite_sequence WHERE name='semantic_tasks';
      INSERT INTO main.sqlite_sequence(name,seq) SELECT name,seq FROM oldtasks.sqlite_sequence WHERE name='semantic_tasks'`)
    for (const [a,b] of [['main','oldtasks'],['oldtasks','main']]) {
      if (db.prepare(`SELECT ${columns} FROM ${a}.semantic_tasks EXCEPT SELECT ${columns} FROM ${b}.semantic_tasks LIMIT 1`).get())
        throw Error('迁移前后浏览器任务记录不一致')
    }
    db.exec('COMMIT')
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK')
    db.exec('DETACH DATABASE oldtasks')
  }
}
