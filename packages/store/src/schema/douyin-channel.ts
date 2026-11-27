export const douyinChannelSchema = `
DROP TRIGGER session_classification_insert;
CREATE TABLE session_classification_next(
 session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
 purpose TEXT NOT NULL CHECK(purpose IN ('user_chat','self_awake','subagent')),
 source_channel TEXT NOT NULL CHECK(source_channel IN ('app','qq','douyin','internal')),
 CHECK((purpose='user_chat' AND source_channel IN ('app','qq','douyin'))
  OR (purpose IN ('self_awake','subagent') AND source_channel='internal')));
INSERT INTO session_classification_next SELECT * FROM session_classification;
DROP TABLE session_classification;
ALTER TABLE session_classification_next RENAME TO session_classification;
CREATE INDEX session_classification_filter ON session_classification(purpose,source_channel,session_id);
CREATE TRIGGER session_classification_insert AFTER INSERT ON sessions BEGIN
 INSERT INTO session_classification(session_id,purpose,source_channel) VALUES(NEW.id,'user_chat','app');
END;
CREATE TABLE douyin_conversations(user_id TEXT NOT NULL,account_id TEXT NOT NULL,kind TEXT NOT NULL,
 target_id TEXT NOT NULL,binding_id TEXT NOT NULL,session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id),
 PRIMARY KEY(user_id,account_id,kind,target_id,binding_id));
CREATE TABLE douyin_channel_inputs(request_key TEXT PRIMARY KEY,request_hash TEXT NOT NULL,
 input_id TEXT NOT NULL UNIQUE REFERENCES inputs(id));
`
