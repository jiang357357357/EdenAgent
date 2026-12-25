import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { constants, copyFileSync, createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { backup, DatabaseSync } from 'node:sqlite'
import { hasCoreTasks, importBrowserTasks } from '@eden/store'
import { accountStorage, agentDatabase, checkIntegrity, coreDatabase, EdenDatabase, openOsDatabase, realmDirectory } from '@eden/store'
import { accountKey } from '../../Server/src/modules/accounts/context.ts'
import { businessVersion } from '../../Server/src/modules/accounts/business-schema.ts'
import { acquireProcessLock } from '../../Server/src/foundation/process-lock.ts'
import { assertLocalPath } from '../../Server/src/modules/maintenance/index.ts'

const receipt = 'database-snapshot.json'
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const sha = value => createHash('sha256').update(value).digest('hex')
async function digest(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

function inventory(root, layout) {
  const files = []
  function add(file, kind, origin, key) {
    assertLocalPath(file)
    for (const suffix of ['-wal','-shm','-journal']) assertLocalPath(file + suffix)
    if (!lstatSync(file).isFile()) throw Error('需要普通文件')
    files.push({ file, kind, origin, key, name: path.relative(root, file).split(path.sep).join('/') })
  }
  add(coreDatabase(root), 'core')
  const os = path.join(root, 'Data/Os/DB/SQLite/monos_db.sqlite3')
  if (existsSync(os)) add(os, 'os')
  for (const origin of ['mon', 'local']) {
    const realm = path.join(realmDirectory(root, layout), origin)
    if (existsSync(agentDatabase(realm))) add(agentDatabase(realm), 'agent', origin)
    const accounts = path.join(realm, 'accounts')
    if (!existsSync(accounts)) continue
    assertLocalPath(accounts)
    for (const directory of readdirSync(accounts).sort()) {
      if (!/^[a-f0-9]{64}$/.test(directory)) throw Error('未知账号目录，请先检查')
      const base = path.join(accounts, directory), meta = path.join(base, 'account.json')
      add(meta, 'metadata')
      const { userId, coreBaseUrl, key } = read(meta)
      if (!userId || typeof userId !== 'string' || userId.length > 128 || typeof coreBaseUrl !== 'string'
        || accountKey(coreBaseUrl, userId) !== key || sha(key) !== directory) throw Error('账号目录身份不匹配')
      add(agentDatabase(accountStorage(base)), 'agent', origin, key)
    }
  }
  return files
}

function inspect({ file, kind, origin, key }, privateCopy = false) {
  if (kind === 'metadata') return
  // SQLite can only clean up its WAL sidecars on last close with write access.
  const db = new DatabaseSync(file, { readOnly: !privateCopy })
  try {
    db.exec('PRAGMA trusted_schema=OFF')
    checkIntegrity(db, true)
    if (kind === 'agent') {
      const meta = name => db.prepare('SELECT value FROM realm_meta WHERE key=?').get(name)?.value
      if (meta('origin') !== origin || meta('account_key') !== key) throw Error('账号或运行环境不匹配')
    } else if (kind === 'core') {
      businessVersion(db)
      db.prepare('SELECT app,name FROM django_migrations LIMIT 0').all()
      hasCoreTasks(db)
    }
    else db.prepare('SELECT id,subject_type,subject_id FROM semantic_tasks LIMIT 0').all()
    return db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row => row.name)
  } finally { db.close() }
}

function upgrade(item) {
  if (item.kind === 'core') {
    const script = fileURLToPath(new URL('./upgrade_core_database.mjs', import.meta.url))
    execFileSync(process.execPath, [script, '--offline', item.file], { stdio: 'inherit' })
  }
  if (item.kind === 'agent') new EdenDatabase(item.file, item.origin, item.key).close()
  if (item.kind === 'os') openOsDatabase(item.file).close()
}

export async function offline(action, layout, root, target) {
  if (!['audit','snapshot','restore','upgrade-copy','consolidate-copy'].includes(action) || !['source','portable'].includes(layout)
    || !root || !path.isAbsolute(root) || (action === 'audit' ? target !== undefined : !target || !path.isAbsolute(target)))
    throw Error('用法: db:offline <audit|snapshot|restore|upgrade-copy|consolidate-copy> <source|portable> <绝对源目录> [全新绝对目标目录]')
  assertLocalPath(root)
  const releases = []
  try {
    const merging = action === 'consolidate-copy'
    const restoring = action === 'restore' || action === 'upgrade-copy' || merging
    let expected
    if (restoring) {
      const manifest = path.join(root, receipt)
      assertLocalPath(manifest)
      expected = read(manifest)
      if (expected.version !== 1 || expected.layout !== layout) throw Error('快照格式或目录布局不匹配')
    } else {
      const realms = realmDirectory(root, layout)
      if (!existsSync(realms)) throw Error('未找到指定布局的运行目录')
      for (const origin of ['mon','local']) {
        const realm = path.join(realms, origin)
        if (!existsSync(realm)) continue
        assertLocalPath(path.join(realm, 'runtime-lock.db'))
        releases.push(acquireProcessLock(realm))
      }
    }
    const files = inventory(root, layout)
    if (restoring) {
      if (expected.files.length !== files.length) throw Error('快照文件数量不匹配')
      for (const [i, { name, file }] of files.entries()) {
        const entry = expected.files[i]
        if (entry.name !== name || entry.sha256 !== await digest(file) ||
          ['-wal','-shm','-journal'].some(suffix => existsSync(file + suffix))) throw Error('快照校验失败')
      }
    }
    if (target) {
      assertLocalPath(target)
      const rel = path.relative(root, target)
      if (!rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))) throw Error('目标不得位于源目录内')
      mkdirSync(target, { mode: 0o700 })
    }
    const report = { version: 1, layout, files: [] }
    for (const [i,item] of files.entries()) {
      const { name, kind, file } = item
      if (merging && kind === 'os') continue
      if (!target) { report.files.push({ kind, tables: inspect(item) }); continue }
      const dest = path.join(target, name)
      mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 })
      if (restoring || kind === 'metadata') {
        copyFileSync(file, dest, constants.COPYFILE_EXCL)
        if (restoring && await digest(dest) !== expected.files[i].sha256) throw Error('恢复副本校验失败')
      } else {
        const db = new DatabaseSync(file, { readOnly: true })
        try { await backup(db, dest) } finally { db.close() }
      }
      const copy = { ...item, file: dest }
      inspect(copy, true)
      if (action === 'upgrade-copy' || merging) {
        upgrade(copy)
        if (merging && kind === 'core') {
          const legacy = files.findIndex(entry => entry.kind === 'os')
          const db = new DatabaseSync(dest)
          try { importBrowserTasks(db, files[legacy]?.file) } finally { db.close() }
          if (legacy >= 0 && await digest(files[legacy].file) !== expected.files[legacy].sha256)
            throw Error('迁移期间旧任务库发生变化')
        }
        inspect(copy, true)
      }
      if (['-wal','-shm','-journal'].some(suffix => existsSync(dest + suffix))) throw Error('副本仍有关联日志')
      report.files.push({ name, kind, sha256: await digest(dest) })
    }
    if (target) {
      inventory(target, layout)
      writeFileSync(path.join(target, receipt), JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 })
    }
    return report
  } finally { for (const release of releases.reverse()) release() }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await offline(...process.argv.slice(2))
  console.log(process.argv[2] === 'audit' ? JSON.stringify(result, null, 2) : '校验完成，文件数 ' + result.files.length)
}
