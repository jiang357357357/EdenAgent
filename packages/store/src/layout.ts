import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

export function agentDatabase(dataRoot: string) {
  return path.join(dataRoot, 'eden-agent.db')
}

export function accountStorage(accountRoot: string) {
  return path.join(accountRoot, 'storage')
}

export function coreDatabase(root: string) {
  return path.join(root, 'Data', 'Core', 'DB', 'SQLite', 'db.sqlite3')
}

export const osDatabaseRelative = 'Data/DB/SQLite/monos_db.sqlite3'

export function realmDirectory(root: string, layout: 'source' | 'portable') {
  return path.join(root, layout === 'source' ? 'Agent/Data' : 'Data/Agent', 'realms')
}

export function checkIntegrity(db: DatabaseSync, full = false) {
  const row = db.prepare(full ? 'PRAGMA integrity_check' : 'PRAGMA quick_check').get()
  if (!row || Object.values(row)[0] !== 'ok') throw new Error('数据库完整性校验失败')
  if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('数据库外键校验失败')
}
