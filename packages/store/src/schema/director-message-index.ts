/** Bounded message pages locate their director records without scanning an entire conversation. */
export const directorMessageIndexSchema = `CREATE INDEX director_runs_message_turn
  ON director_runs(session_id,turn_id,created_at,id);`
