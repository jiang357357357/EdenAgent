/** Old hosts cannot rehydrate tool payloads that use this durable encoding. */
export const eventContentSchema = `INSERT INTO realm_meta(key,value) VALUES ('event_content_scope','model-and-tool.v1');`
