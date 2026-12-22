// Index source identities, never duplicate chat text. Backfill reminders only.
export const inboxSchema = `
CREATE TABLE notification_inbox (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, source TEXT NOT NULL, read_at INTEGER,
  UNIQUE(kind,source)
);
CREATE INDEX notification_unread ON notification_inbox(seq) WHERE read_at IS NULL;
INSERT INTO notification_inbox(kind,source,read_at)
  SELECT kind,id,seen FROM (
    SELECT 'desktop' AS kind,id,closed_at AS seen,created_at FROM desktop_reminders
    UNION ALL SELECT 'memo',id,read_at,created_at FROM memo_notifications
  ) ORDER BY created_at,id;
CREATE TRIGGER inbox_desktop AFTER INSERT ON desktop_reminders BEGIN
  INSERT INTO notification_inbox(kind,source,read_at) VALUES('desktop',NEW.id,NEW.closed_at);
END;
CREATE TRIGGER inbox_close AFTER UPDATE OF closed_at ON desktop_reminders WHEN NEW.closed_at IS NOT NULL BEGIN
  UPDATE notification_inbox SET read_at=COALESCE(read_at,NEW.closed_at) WHERE kind='desktop' AND source=NEW.id;
END;
CREATE TRIGGER inbox_memo AFTER INSERT ON memo_notifications BEGIN
  INSERT INTO notification_inbox(kind,source,read_at) VALUES('memo',NEW.id,NEW.read_at);
END;
CREATE TRIGGER inbox_ack AFTER UPDATE OF read_at ON memo_notifications WHEN NEW.read_at IS NOT NULL BEGIN
  UPDATE notification_inbox SET read_at=NEW.read_at WHERE kind='memo' AND source=NEW.id;
END;
CREATE TRIGGER inbox_turn AFTER INSERT ON events
WHEN NEW.kind IN ('turn.completed','turn.failed','input.interrupted')
AND EXISTS(SELECT 1 FROM session_classification WHERE session_id=NEW.session_id AND purpose='user_chat' AND source_channel='app')
BEGIN
  INSERT INTO notification_inbox(kind,source) VALUES('session',NEW.id);
END;
`
