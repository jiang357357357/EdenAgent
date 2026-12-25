import { isDeepStrictEqual } from 'node:util'

function copy_backgrounds(db) {
  const sources=db.prepare(`SELECT id,name,description,worldview,theme,rules,history,tendency,detailed_info,vector_collection
    FROM narrative_world WHERE creator_id=? AND (id=? OR id IN
    (SELECT world_id FROM characters_character_worlds WHERE character_id=?))`)
  const update=db.prepare('UPDATE characters_character SET background_context=? WHERE id=?')
  for (const {id,creator_id,origin_world_id} of db.prepare(
    'SELECT id,creator_id,origin_world_id FROM characters_character WHERE creator_id IS NOT NULL').iterate()) {
    const rows=sources.all(creator_id,origin_world_id,id)
    if (!rows.length) continue
    const owned={}
    for (const {id:key,...row} of rows) {
      for (const field of ['worldview','theme','rules','history','tendency','detailed_info'])
        row[field]=row[field]===null?null:JSON.parse(row[field])
      owned[key]=row
    }
    const choice=origin_world_id??(rows.length===1?rows[0].id:null)
    update.run(JSON.stringify({selected:owned[choice]?String(choice):null,sources:owned}),id)
  }
}

function conflicts(db) {
  const ids=new Set()
  for (const table of ['channel_user_messages','channel_character_messages','channel_system_events']) {
    const update=db.prepare('UPDATE '+table+' SET payload=? WHERE id=?')
    const rows=db.prepare(`SELECT m.id,m.thread_id,m.payload,m.conversation_link_id FROM ${table} m
      LEFT JOIN channel_conversation_link c ON c.id=m.conversation_link_id
      WHERE m.thread_id IS NOT NULL AND m.thread_id IS NOT c.thread_id`)
    for (const row of rows.iterate()) {
      const payload=JSON.parse(row.payload)
      if (!payload || typeof payload!=='object' || Array.isArray(payload) || '_original_thread_id' in payload)
        throw Error('无法安全保留渠道消息的来源')
      update.run(JSON.stringify({...payload,_original_thread_id:row.thread_id}),row.id)
      ids.add(row.conversation_link_id)
    }
  }
  return ids
}

function archive(db,row) {
  const {id,thread_id:thread,channel,scope,scope_id:scopeId,owner_user_id:owner,dm_character_id:primary}=row
  const legacy={origin:'ConversationLink.ConversationLink',id,thread,type:row.thread_type,description:row.description,channel,scope,scopeId}
  const external='channel-'+id
  const existing=db.prepare("SELECT id,session_payload FROM Agent_session_map WHERE user_id=? AND source='channel' AND external_session_id=?")
    .get(owner,external)
  if (existing) {
    if (!isDeepStrictEqual(JSON.parse(existing.session_payload)?.legacy,legacy)) throw Error('渠道会话编号冲突')
    return existing.id
  }
  const title=Array.from(row.name+' · '+channel+' '+scopeId).slice(0,255).join('')
  return db.prepare(`INSERT INTO Agent_session_map(user_id,source,external_session_id,title,status,session_payload,
    assistant_id,character_id,created_at,updated_at,mode,director_policy,session_events_payload)
    VALUES(?,'channel',?,?,'archived',?,?,?,?,?,'companion','{}','[]')`)
    .run(owner,external,title,JSON.stringify({legacy}),primary,primary,row.created_at,row.updated_at).lastInsertRowid
}

function bind_channel_history(db,now) {
  const blocked=conflicts(db)
  const rows=db.prepare(`SELECT l.*,t.name,t.thread_type,t.description,t.dm_character_id,t.character_reply_order
    FROM channel_conversation_link l JOIN narrative_thread t ON t.id=l.thread_id
    LEFT JOIN characters_character c ON c.id=t.dm_character_id
    WHERE l.owner_user_id=t.owner_user_id AND (t.creator_id IS NULL OR t.creator_id=l.owner_user_id)
    AND (t.dm_character_id IS NULL OR c.creator_id=l.owner_user_id)`)
  const people=db.prepare(`SELECT c.id FROM characters_character c JOIN narrative_thread_characters m ON m.character_id=c.id
    WHERE m.thread_id=? AND c.creator_id=? ORDER BY c.created_at DESC`)
  const add=db.prepare(`INSERT INTO Agent_session_participant(session_map_id,assistant_id,character_id,position,enabled,
    config_snapshot,joined_at,updated_at) VALUES(?,?,?,?,1,'{}',?,?) ON CONFLICT(session_map_id,assistant_id) DO NOTHING`)
  const bind=db.prepare('UPDATE channel_conversation_link SET agent_session_id=? WHERE id=?')
  for (const row of rows.iterate()) {
    if (blocked.has(row.id)) continue
    const session=archive(db,row)
    const ids=people.all(row.thread_id,row.owner_user_id).map(item=>item.id)
    if (row.dm_character_id && !ids.includes(row.dm_character_id)) ids.push(row.dm_character_id)
    const order=new Map((JSON.parse(row.character_reply_order)??[]).map((id,i)=>[String(id),i]))
    const rank=id=>order.get(String(id))??order.size
    ids.sort((a,b)=>rank(a)-rank(b)).forEach((id,index)=>add.run(session,id,id,index,now,now))
    bind.run(session,row.id)
  }
}

function bind_saved_games(db) {
  db.exec(`UPDATE story_game_session AS g SET agent_session_id=(
    SELECT s.id FROM Agent_session_map s WHERE s.source='story' AND s.user_id=g.user_id
    AND s.external_session_id='story-'||g.thread_id AND json_extract(s.session_payload,'$.legacy.thread')=g.thread_id)`)
}

function retire(db) {
  db.exec(`UPDATE memory_work SET kind='forgotten',status='idle',locked_until=NULL,lease_token='',last_error=''
    WHERE kind='index' AND json_type(payload,'$.suppression_key') IS NOT NULL;
    DELETE FROM memory_work WHERE kind='index'`)
}

function preserve_unmatched_links(db) {
  for (const [table,missing] of [
    ['story_call_process','NOT EXISTS (SELECT 1 FROM story_call_session s WHERE s.process_id=r.id AND s.thread_id=r.thread_id)'],
    ['story_call_message','NOT EXISTS (SELECT 1 FROM story_call_session s WHERE s.id=r.session_id AND s.thread_id=r.thread_id)'],
  ]) {
    const rows=`FROM ${table} AS r WHERE r.thread_id IS NOT NULL AND ${missing}`
    if (db.prepare(`SELECT 1 ${rows} AND (json_type(metadata) IS NOT 'object'
      OR json_type(metadata,'$._original_thread_id') IS NOT NULL)`).get())
      throw Error('无法安全保留原通话线程关联 '+table)
    db.exec(`UPDATE ${table} SET metadata=json_set(metadata,'$._original_thread_id',thread_id)
      WHERE id IN (SELECT r.id ${rows})`)
  }
}

function retire_legacy_connections(db,now) {
  db.exec(`UPDATE esp32_device SET esp_status='offline'
    WHERE id IN (SELECT device_id FROM esp32_device_session WHERE connected)`)
  db.prepare(`UPDATE esp32_device_session SET connected=0,connection_id='',ended_at=?
    WHERE connected OR ended_at IS NULL`).run(now)
}

function populate_absolute_expiry(db) {
  // Django stores UTC with optional microseconds. Keep the original clock precision.
  if (db.prepare(`SELECT 1 FROM users_auth_token WHERE date(substr(created,1,10),'+7 days') IS NULL
    OR date(substr(created,1,10),'+0 days') IS NOT substr(created,1,10)
    OR substr(created,11,1) NOT IN (' ','T')
    OR time(substr(created,12,8)) IS NOT substr(created,12,8) OR substr(created,12,2)>='24'
    OR (length(created)<>19 AND substr(created,20) NOT GLOB '.[0-9][0-9][0-9][0-9][0-9][0-9]')`).get())
    throw Error('旧令牌创建时间格式不兼容')
  db.exec(`UPDATE users_auth_token SET absolute_expires_at=
    date(substr(created,1,10),'+7 days')||' '||substr(created,12)`)
}

export const transforms=new Map(Object.entries({copy_backgrounds,bind_channel_history,bind_saved_games,retire,
  preserve_unmatched_links,retire_legacy_connections,populate_absolute_expiry}))
