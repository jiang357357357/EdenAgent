import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseEnv } from 'node:util'
import { IdentityStore } from '../../Server/src/modules/accounts/identity-store.ts'
import { verifyServiceSchema } from '../../Server/src/modules/accounts/service-schema.ts'
import { hashAccountPassword } from '../../Server/src/modules/accounts/identity-session.ts'
import { deployDefaults } from './deploy_defaults.mjs'

const root = path.resolve(process.env.MON_WORKSPACE_ROOT ?? process.cwd())
if (!existsSync(path.join(root,'.monworkspace')) || !existsSync(path.join(root,'.monconfig')))
  throw Error('未找到工作区')
const authorization = path.join(root, 'Config/ENV/service-auth.env')
const profile = 'SELECT id,username,role,is_staff AS isStaff,is_superuser AS isSuperuser,date_joined AS dateJoined,last_login AS lastLogin FROM users_user'
function user(row) {
  return row ? {...row, isStaff: Boolean(row.isStaff), isSuperuser: Boolean(row.isSuperuser)} : null
}

function binding() {
  const text = existsSync(authorization) ? readFileSync(authorization,'utf8').replace(/^\uFEFF/,'') : ''
  return { ...parseEnv(text), text }
}

function bind(id) {
  const old = binding()
  if (existsSync(authorization) && !old.MON_SERVICE_SHARED_SECRET?.trim())
    throw Error('已有服务身份缺少共享密钥，请先恢复原配置')
  const lines = old.text.split(/\r?\n/).filter(line => !/^\s*(?:export\s+)?MON_SERVICE_(USER_ID|USER)\s*=/.test(line))
  if (!old.MON_SERVICE_SHARED_SECRET) lines.push('MON_SERVICE_SHARED_SECRET='+randomBytes(32).toString('hex'))
  lines.push('MON_SERVICE_USER_ID='+id, '')
  mkdirSync(path.dirname(authorization), {recursive:true, mode:0o700})
  const temp = authorization+'.'+randomUUID()
  writeFileSync(temp,lines.join('\n'),{flag:'wx',mode:0o600})
  renameSync(temp,authorization)
}

async function main() {
  const request = JSON.parse(process.env.MON_CONFIGAPP_PAYLOAD)
  delete process.env.MON_CONFIGAPP_PAYLOAD
  const {action,id,role='user'} = request
  const file = path.join(root,'Data/Core/DB/SQLite/db.sqlite3')
  if (!existsSync(file)) {
    const init = path.join(root,'scripts/initialize-service.mjs')
    if (existsSync(path.join(root,'runtime/agent/server/configapp-users.mjs')))
      execFileSync(process.execPath,[init],{windowsHide:true})
    else {
      if (existsSync(path.join(root,'Core/Data/DB/SQLite/db.sqlite3')) || existsSync(path.join(root,'Data/Core/.service-initialized')))
        throw Error('请先迁移或恢复已有服务库')
      mkdirSync(path.dirname(file),{recursive:true})
      execFileSync(process.execPath,[fileURLToPath(new URL('./init_core_database.mjs',import.meta.url)),file],{windowsHide:true})
    }
  }
  const store = new IdentityStore('http://127.0.0.1:40092',file)
  verifyServiceSchema(store)
  const passwordAction = action==='create' || action==='reset_password'
  if (passwordAction && (typeof request.password!=='string' || !request.password.trim() || request.password.length>4096))
    throw Error('密码为空或过长')
  const password = passwordAction ? await hashAccountPassword(request.password) : undefined
  const result = store.transaction(db => {
    const lookup = id => user(db.prepare(profile+' WHERE id=?').get(id))
    if (action==='list') return { users:db.prepare(profile+' ORDER BY id').all().map(user) }
    const auth = binding()
    const bound = auth.MON_SERVICE_USER_ID ? lookup(Number(auth.MON_SERVICE_USER_ID))
      : auth.MON_SERVICE_USER ? user(db.prepare(profile+' WHERE username=?').get(auth.MON_SERVICE_USER)) : null
    if (action==='service_account') return {binding:{user:bound,state:!auth.MON_SERVICE_USER_ID && !auth.MON_SERVICE_USER
      ? 'unconfigured' : bound && auth.MON_SERVICE_SHARED_SECRET ? 'ready' : 'invalid'}}
    if (!['guest','user','admin','engineer'].includes(role)) throw Error('不支持的账号类型')
    const flags = [role, Number(['admin','engineer'].includes(role)), Number(role==='engineer')]
    const now = new Date().toISOString().replace('T',' ').replace('Z','000')
    if (action==='create') {
      const name = request.username?.trim()
      if (!name || name.length>150 || name.includes('\0')) throw Error('用户名无效')
      const inserted = db.prepare('INSERT INTO users_user(username,password,role,is_staff,is_superuser,date_joined) VALUES(?,?,?,?,?,?)')
        .run(name,password,...flags,now)
      return {user:lookup(inserted.lastInsertRowid)}
    }
    if (!Number.isSafeInteger(id) || !lookup(id)) throw Error('未找到账号')
    if (action==='deploy_defaults') {
      deployDefaults(db,root,id,now)
      return {message:'默认数据已部署'}
    }
    if (action==='bind_service') return {message:'后台服务账号已设置'}
    if (action==='set_role') db.prepare('UPDATE users_user SET role=?,is_staff=?,is_superuser=? WHERE id=?').run(...flags,id)
    else if (action==='reset_password') db.prepare('UPDATE users_user SET password=? WHERE id=?').run(password,id)
    else if (action==='delete') {
      if (bound?.id===id) throw Error('请先切换后台服务账号')
    } else throw Error('不支持的账号操作')
    for (const table of ['authtoken_token','users_auth_token']) db.prepare('DELETE FROM '+table+' WHERE user_id=?').run(id)
    if (action==='delete') db.prepare('DELETE FROM users_user WHERE id=?').run(id)
    return {message:action==='delete'?'用户已删除':'账号已更新，请重新登录'}
  })
  if (action==='bind_service' || (action==='deploy_defaults' && request.bindService===true)) bind(id)
  console.log('MON_CONFIGAPP_JSON:'+JSON.stringify({ok:true,...result}))
}
main().catch(error=>{ console.error(error.message); process.exitCode=1 })
