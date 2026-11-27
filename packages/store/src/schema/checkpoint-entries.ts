export const checkpointEntriesSchema = `CREATE TABLE checkpoint_entries (
  session_id TEXT NOT NULL REFERENCES sessions(id),
  actor_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK(position >= 0),
  entry_hash TEXT NOT NULL,
  entry_json TEXT NOT NULL,
  PRIMARY KEY(session_id, actor_id, position)
);`
