-- ゴミ箱の削除で処理が中断しても、原本の削除を再開できるようにする。
CREATE TABLE library_purge_queue (id TEXT PRIMARY KEY);
CREATE TABLE library_purge_lease (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  token TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- 削除待ちの原本を、並行する登録やメモ編集から再利用しない。
CREATE TRIGGER guard_purging_library_item BEFORE INSERT ON library_items
WHEN EXISTS (SELECT 1 FROM library_purge_queue WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'library item purge in progress');
END;

CREATE TRIGGER guard_purging_note_attachment BEFORE INSERT ON note_attachments
WHEN EXISTS (SELECT 1 FROM library_purge_queue WHERE id IN (NEW.note_id, NEW.attachment_id))
BEGIN
  SELECT RAISE(ABORT, 'library item purge in progress');
END;
