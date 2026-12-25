import { DatabaseSync, backup } from 'node:sqlite'
import { closeSync, existsSync, linkSync, lstatSync, openSync, realpathSync, unlinkSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import baseline from '../../Server/src/modules/accounts/core-schema.json' with {type:'json'}
import upgrades from '../../Server/src/modules/accounts/core-upgrades.json' with {type:'json'}
import { transforms } from './core_upgrade_transforms.mjs'
import { adoptBusinessSchema, businessVersion } from '../../Server/src/modules/accounts/business-schema.ts'

const key=([app,name])=>app+'/'+name
const known=new Set(baseline.migrations.map(key))
function plan(db) {
  const applied=new Set()
  // The former SharedWorkspace app owned an independent migration record.
  let sharedWorkspace = false
  for (const {app,name} of db.prepare('SELECT app,name FROM django_migrations').all()) {
    const id=key([app,name])
    if (id==='SharedWorkspace/0001_initial' && !sharedWorkspace) {
      sharedWorkspace=true
      continue
    }
    if (!known.has(id)||applied.has(id)) throw Error('服务库含未知或重复的迁移记录')
    applied.add(id)
  }
  const pending=[]
  for (const item of upgrades) {
    const id=key([item.app,item.name])
    if (applied.has(id)) {
      if (item.dependencies.some(dep=>!applied.has(key(dep)))) throw Error('迁移依赖不完整 '+id)
    } else pending.push(item)
  }
  for (const item of pending) {
    if (item.dependencies.some(dep=>!applied.has(key(dep)))) throw Error('缺少历史依赖，请先用原版本升级')
    applied.add(key([item.app,item.name]))
  }
  if (applied.size!==known.size) throw Error('服务库版本不在独立升级范围，请先用原版本升级')
  return pending
}

function verify(db) {
  adoptBusinessSchema(db)
  if (db.prepare('PRAGMA foreign_key_check').get()||db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')
    throw Error('服务库完整性检查失败')
}

function modelPermissions(db,app,model) {
  const [type]=baseline.types.find(([,a,m])=>a===app&&m===model)
  db.prepare('INSERT INTO django_content_type(app_label,model) VALUES(?,?) ON CONFLICT(app_label,model) DO NOTHING').run(app,model)
  const {id}=db.prepare('SELECT id FROM django_content_type WHERE app_label=? AND model=?').get(app,model)
  const insert=db.prepare(`INSERT INTO auth_permission(name,content_type_id,codename) VALUES(?,?,?)
    ON CONFLICT(content_type_id,codename) DO NOTHING`)
  for (const [,name,ref,code] of baseline.permissions) if (ref===type) insert.run(name,id,code)
}

function apply(db,item,now) {
  for (const [table,fields] of Object.entries(item.before)) {
    const names=db.prepare('SELECT name FROM pragma_table_xinfo(?)').all(table).map(r=>r.name).sort()
    if (JSON.stringify(names)!==JSON.stringify(fields)) throw Error('旧库字段与迁移起点不符 '+table)
  }
  for (const step of item.steps) {
    if (typeof step==='string') db.exec(step)
    else transforms.get(step.transform)(db,now)
  }
  if (item.app==='Memory'&&item.name==='0005_character_bank') modelPermissions(db,item.app,'memoryproposal')
  if (item.app==='Users'&&item.name==='0007_mobile_pairing') modelPermissions(db,item.app,'mobilepairing')
  if (item.app==='Esp32'&&item.name==='0008_connection_lifecycle') modelPermissions(db,item.app,'esp32calllease')
  db.prepare('INSERT INTO django_migrations(app,name,applied) VALUES(?,?,?)').run(item.app,item.name,now)
}

function migrate(db, offline = false) {
  if (!offline) db.exec('PRAGMA journal_mode=DELETE')
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=OFF; BEGIN EXCLUSIVE')
  try {
    businessVersion(db)
    const steps=plan(db)
    if (offline && !steps.length) {
      verify(db)
      db.exec('COMMIT')
      return 0
    }
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view')").get())
      throw Error('含自定义触发器或视图，请先核对')
    if (db.prepare('PRAGMA foreign_key_check').get()) throw Error('源库外键检查失败')
    const removed=new Set(steps.flatMap(step=>step.steps).filter(sql=>typeof sql==='string')
      .map(sql=>/^DROP INDEX "([^"]+)"/.exec(sql)?.[1]).filter(Boolean))
    for (const step of steps) for (const name of step.removedIndexes) removed.add(name)
    const indexes=db.prepare("SELECT name FROM sqlite_schema WHERE type='index' AND sql IS NOT NULL").all()
    const sequences=db.prepare('SELECT name,seq FROM sqlite_sequence').all()
    const now=new Date().toISOString().replace('T',' ').replace('Z','000')
    for (const item of steps) apply(db,item,now)
    const exists=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='index' AND name=?")
    const lost=indexes.filter(({name})=>!removed.has(name)&&!exists.get(name))
    if (lost.length) throw Error('升级会丢失未登记的索引 '+lost.map(row=>row.name).join(', '))
    for (const {name,seq} of sequences) {
      const result=db.prepare('UPDATE sqlite_sequence SET seq=max(seq,?) WHERE name=?').run(seq,name)
      if (!result.changes) db.prepare('INSERT INTO sqlite_sequence(name,seq) VALUES(?,?)').run(name,seq)
    }
    verify(db)
    db.exec('COMMIT')
    return steps.length
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}

// The source checkout and portable layout may point at the same realm via a junction.
function withOfflineWorkspace(file, operation) {
  const root = path.resolve(path.dirname(file), '../../../..')
  if (path.relative(root, file) !== path.join('Data','Core','DB','SQLite','db.sqlite3'))
    return operation()
  const locks = new Map()
  try {
    for (const base of ['Agent/Data', 'Data/Agent']) {
      const lock = path.join(root, base, 'realms/mon/runtime-lock.db')
      if (!existsSync(lock)) continue
      const canonical = realpathSync.native(lock)
      if (locks.has(canonical)) continue
      const owner = new DatabaseSync(canonical)
      locks.set(canonical, owner)
      try { owner.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE') }
      catch (cause) { throw Error('请先停止 Agent，再执行离线迁移', { cause }) }
    }
    return operation()
  } finally {
    for (const owner of locks.values()) owner.close()
  }
}

function upgradeOffline(target) {
  const db = new DatabaseSync(target)
  try {
    if (['off','memory'].includes(db.prepare('PRAGMA journal_mode').get().journal_mode))
      throw Error('数据库未启用持久事务日志')
    console.log('服务库已检查，完成迁移 '+migrate(db,true)+' 项。')
  } finally { db.close() }
}

const [source,target]=process.argv.slice(2)
if (process.argv.length===4 && source==='--offline' && path.isAbsolute(target) && /\.sqlite3$/i.test(target)) {
  if (!lstatSync(target).isFile()) throw Error('服务库必须是已有普通文件')
  withOfflineWorkspace(target, () => upgradeOffline(target))
} else {
  if (process.argv.length!==4 || ![source,target].every(file=>path.isAbsolute(file)&&/\.sqlite3$/i.test(file)))
    throw Error('请提供原库和新库的 .sqlite3 绝对路径')
  if (!lstatSync(source).isFile()) throw Error('源库必须是普通文件')
  function checkTarget() {
    if (['','-wal','-shm','-journal'].some(suffix=>existsSync(target+suffix))) throw Error('目标库或关联文件已存在')
  }
  checkTarget()
  const temp=path.join(path.dirname(target),'.eden-upgrade-'+randomUUID()+'.sqlite3')
  closeSync(openSync(temp,'wx',0o600))
  try {
    const input=new DatabaseSync(source,{readOnly:true})
    try { await backup(input,temp) } finally { input.close() }
    const db=new DatabaseSync(temp)
    let count
    try { count=migrate(db) } finally { db.close() }
    checkTarget()
    linkSync(temp,target)
    console.log('服务库副本已通过检查，完成迁移 '+count+' 项。原库未替换。')
  } finally {
    unlinkSync(temp)
  }
}
