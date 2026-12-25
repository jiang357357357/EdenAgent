import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { extract } from 'tar'
import { LocationService } from '../../Server/src/modules/location/location-service.ts'

const {values,positionals} = parseArgs({ allowPositionals:true, options:{
  root:{type:'string'}, archive:{type:'string'}, version:{type:'string'}, sha256:{type:'string'}, size:{type:'string'},
} })
const root = path.resolve(values.root)
const reply = data => console.log('MON_LOCATION_RESOURCE_JSON:'+JSON.stringify({resourceId:'location-cn',resourceRoot:root,...data}))

async function status(folder) {
  if (!existsSync(path.join(folder,'active.json'))) return {available:false}
  const response = await new LocationService(folder).direct({action:'status'})
  if (response.status!==200 || !response.data.available) throw Error('无效的地点索引')
  return response.data
}

async function install() {
  const {version,archive,sha256,size} = values
  if (!version || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/.test(version) || version.includes('..'))
    throw Error('地点资源版本无效')
  const bytes = await readFile(archive)
  if (bytes.length!==Number(size) || createHash('sha256').update(bytes).digest('hex')!==sha256)
    throw Error('地点资源校验失败')
  await mkdir(root,{recursive:true})
  const stage = await mkdtemp(path.join(root,'.install-'))
  const directory = version+'-'+randomUUID().replaceAll('-','')
  try {
    const seen = new Set()
    let invalid = false
    let total = 0
    const folder = 'location-cn-'+version
    const writer = extract({cwd:stage,strict:true,preserveOwner:false,filter(name,entry) {
      const clean = name.replace(/\/$/,'')
      const parts = clean.split('/')
      total += entry.size
      if (!['File','Directory'].includes(entry.type) || parts[0]!==folder || seen.has(clean.toLowerCase())
          || parts.some(part=>part!=='.mon-location-build-root' && !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part)||part.endsWith('.'))
          || total>1024**3 || seen.size>=20000) invalid = true
      seen.add(clean.toLowerCase())
      return !invalid
    }})
    await new Promise((resolve,reject)=>writer.once('close',resolve).once('error',reject).end(bytes))
    if (invalid) throw Error('地点资源包含无效条目')
    const pointer = path.join(stage,'active.json')
    await writeFile(pointer,JSON.stringify({version,directory:folder}),{flag:'wx'})
    const result = await status(stage)
    if (result.version!==version) throw Error('地点资源版本不匹配')
    await writeFile(pointer,JSON.stringify({version,directory}))
    await rename(path.join(stage,folder),path.join(root,directory))
    await rename(pointer,path.join(root,'active.json'))
    return {...result,installed:true,path:path.join(root,directory)}
  } finally { await rm(stage,{recursive:true,force:true}) }
}

try {
  if (positionals.length!==1 || !['status','install'].includes(positionals[0])) throw Error('需要 status 或 install')
  reply(await (positionals[0]==='status' ? status(root) : install()))
} catch (error) {reply({available:false,installed:false,error:error.message});process.exitCode=1}
