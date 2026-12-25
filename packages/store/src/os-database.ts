import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

export const taskSchema = `CREATE TABLE IF NOT EXISTS semantic_tasks (
 id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT NOT NULL,description TEXT,initiator_type TEXT,initiator_id TEXT,
 subject_type TEXT,subject_id TEXT,object_type TEXT,object_id TEXT,status TEXT,priority TEXT,progress REAL,scope TEXT,intent TEXT,
 created_at TEXT,updated_at TEXT,due_at TEXT,completed_at TEXT,context TEXT,metadata TEXT);
 CREATE INDEX IF NOT EXISTS idx_semantic_tasks_subject_status ON semantic_tasks(subject_type,subject_id,status);`

/** The browser task store has no account binding. Never initialize it in another store. */
export function openOsDatabase(filename: string) {
  mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(filename)
  try {
    db.exec('PRAGMA busy_timeout=5000')
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()
    if (tables.some(row => row.name === 'django_migrations' || row.name === 'realm_meta') ||
      (tables.length && !tables.some(row => row.name === 'semantic_tasks')))
      throw new Error('本地任务数据库身份不匹配')
    db.exec('BEGIN IMMEDIATE')
    db.exec(taskSchema)
    db.prepare('SELECT id,title,description,initiator_type,initiator_id,subject_type,subject_id,object_type,object_id,' +
      'status,priority,progress,scope,intent,created_at,updated_at,due_at,completed_at,context,metadata FROM semantic_tasks LIMIT 0').all()
    db.exec('COMMIT')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
