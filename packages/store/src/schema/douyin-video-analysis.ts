export const douyinVideoAnalysisSchema = `
CREATE TABLE douyin_video_analysis(
 session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,turn_id TEXT NOT NULL,job_id TEXT NOT NULL,
 metadata_json TEXT NOT NULL,timeline_read INTEGER NOT NULL DEFAULT 0,frames_read INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(session_id,turn_id,job_id));
`
