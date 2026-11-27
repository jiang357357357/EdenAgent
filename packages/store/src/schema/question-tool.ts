/** Bind a pending user decision to its real runtime tool invocation across reconnects. */
export const questionToolSchema = `ALTER TABLE question_requests ADD COLUMN tool_call_id TEXT;`
