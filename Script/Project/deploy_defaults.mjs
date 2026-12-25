import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { unzipSync } from 'fflate'

const digest = data => createHash('sha256').update(data).digest('hex')
const galleryHash = 'dfff27cab18c56ac97572882267b769df9eefe6751fc5ea36454d4f357a20f78'

function mediaPath(value, ids) {
  return value.replace(/^characters\/(spine|visual_actions)\/(\d+)\//, (_, type, id) => {
    const actual = ids.get('characters_character:' + id)
    if (!actual) throw Error('图库角色引用无效')
    return 'characters/' + type + '/' + actual + '/'
  })
}

function installMedia(source, media, data, ids) {
  function install(bytes, hash, outputs) {
    if (!bytes || digest(bytes) !== hash) throw Error('角色媒体校验失败')
    for (const output of outputs) {
      const file = path.join(media, mediaPath(output, ids))
      mkdirSync(path.dirname(file), { recursive: true })
      if (!existsSync(file)) writeFileSync(file, bytes, { flag: 'wx' })
      else if (digest(readFileSync(file)) !== hash) throw Error('角色媒体与现有文件冲突，已保留原件')
    }
  }
  for (const [archive, [hash, entries]] of Object.entries(data.archives)) {
    const bytes = readFileSync(path.join(source, archive))
    if (digest(bytes) !== hash) throw Error('角色图库版本或校验值不匹配')
    const files = unzipSync(bytes, { filter: file => Object.hasOwn(entries, file.name) })
    for (const [name, [sha, outputs]] of Object.entries(entries)) install(files[name], sha, outputs)
  }
  for (const [hash, outputs] of Object.entries(data.extra))
    install(readFileSync(path.join(source, path.basename(outputs[0]))), hash, outputs)
}

// The pinned gallery contains declarative defaults only. Remap every relationship per owner.
export function deployDefaults(db, root, owner, now) {
  const source = ['Resources/CharacterGallery', 'Data/Core/Cache/CharacterAssets']
    .map(item => path.join(root, item)).find(item => existsSync(path.join(item, 'default-accounts.json')))
  if (!source) throw Error('缺少独立角色图库默认数据')
  const raw = readFileSync(path.join(source, 'default-accounts.json'))
  if (digest(raw) !== galleryHash) throw Error('默认角色资料校验失败')
  const data = JSON.parse(raw)
  const ids = new Map([['users_user:1', owner]])
  const retained = new Set()
  const order = ['narrative_world', 'characters_character', 'characters_character_worlds', 'characters_costume',
    'characters_spine_asset', 'characters_spine_texture', 'characters_visual_action',
    'characters_visual_action_group', 'characters_visual_action_group_item', 'user_agent_settings']
  for (const table of order) {
    const links = db.prepare('SELECT * FROM pragma_foreign_key_list(?)').all(table)
    const dates = db.prepare("SELECT name FROM pragma_table_info(?) WHERE name IN ('created_at','updated_at')").all(table)
    for (const { id, ...row } of data.tables[table]) {
      const key = table + ':' + id
      if (table === 'narrative_world' || table === 'characters_character') {
        const old = db.prepare('SELECT id FROM '+table+' WHERE creator_id=? AND name=? ORDER BY id LIMIT 1').get(owner,row.name)
        if (old) { ids.set(key, old.id); retained.add(key); continue }
      }
      if (table === 'user_agent_settings') {
        const old = db.prepare('SELECT id FROM user_agent_settings WHERE user_id=?').get(owner)
        if (old) {
          db.prepare('UPDATE user_agent_settings SET default_character_id=?,updated_at=? WHERE id=? AND default_character_id IS NULL')
            .run(ids.get('characters_character:'+row.default_character_id),now,old.id)
          continue
        }
      }
      if (table === 'characters_character') {
        row.default_visual_action_id = null
        row.vector_collection = ''
      }
      let skip = false
      for (const link of links) {
        if (row[link.from] == null) continue
        const foreign = link.table + ':' + row[link.from]
        if (retained.has(foreign) && link.table !== 'narrative_world' && table !== 'user_agent_settings') skip = true
        else if (!ids.has(foreign)) throw Error('默认数据缺少关联 '+foreign)
        row[link.from] = ids.get(foreign)
      }
      if (skip) { retained.add(key); continue }
      for (const field of ['file','skeleton_file','atlas_file','static_image','dynamic_preview'])
        if (row[field]) row[field] = mediaPath(row[field], ids)
      for (const date of dates) row[date.name] = now
      const fields = Object.keys(row)
      const sql = 'INSERT INTO '+table+' ('+fields.map(name=>'"'+name+'"').join(',')+') VALUES ('+fields.map(()=>'?').join(',')+')'
      ids.set(key, db.prepare(sql).run(...Object.values(row)).lastInsertRowid)
    }
  }
  for (const row of data.tables.characters_character) {
    const key = 'characters_character:'+row.id
    if (retained.has(key)) continue
    const id = ids.get(key)
    db.prepare('UPDATE characters_character SET vector_collection=?,default_visual_action_id=? WHERE id=?')
      .run('char_memory_'+id, ids.get('characters_visual_action:'+row.default_visual_action_id) ?? null, id)
  }
  installMedia(source, path.join(root, 'Data/Core/File'), data, ids)
}
