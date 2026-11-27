// Compacted ranges change durable sequence semantics. Older servers must reject the new database version.
export const streamRetentionSchema = `INSERT INTO realm_meta(key,value) VALUES ('event_sequence_format','eden.stream.ranges.v1');`
