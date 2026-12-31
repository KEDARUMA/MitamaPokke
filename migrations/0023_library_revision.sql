-- 一覧・検索・メモを更新する必要がある場合だけ、ブラウザーに変更を知らせる。
CREATE TABLE library_revision (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  revision INTEGER NOT NULL
);
INSERT INTO library_revision VALUES (1, 0);

CREATE TRIGGER library_revision_item_insert AFTER INSERT ON library_items BEGIN
  UPDATE library_revision SET revision = revision + 1 WHERE singleton = 1;
END;
CREATE TRIGGER library_revision_item_update AFTER UPDATE ON library_items
WHEN NEW.file_name IS NOT OLD.file_name OR NEW.mime_type IS NOT OLD.mime_type
  OR NEW.size IS NOT OLD.size OR NEW.uploaded_at IS NOT OLD.uploaded_at
  OR NEW.labels_override IS NOT OLD.labels_override OR NEW.trashed_at IS NOT OLD.trashed_at
  OR NEW.attachment_only IS NOT OLD.attachment_only
BEGIN
  UPDATE library_revision SET revision = revision + 1 WHERE singleton = 1;
END;
CREATE TRIGGER library_revision_item_delete AFTER DELETE ON library_items BEGIN
  UPDATE library_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER library_revision_note_insert AFTER INSERT ON note_edits BEGIN
  UPDATE library_revision SET revision = revision + 1 WHERE singleton = 1;
END;
CREATE TRIGGER library_revision_note_update AFTER UPDATE OF version ON note_edits
WHEN NEW.version IS NOT OLD.version
BEGIN
  UPDATE library_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER library_revision_attachment_insert AFTER INSERT ON note_attachments BEGIN
  UPDATE library_revision SET revision = revision + 1 WHERE singleton = 1;
END;
CREATE TRIGGER library_revision_attachment_delete AFTER DELETE ON note_attachments BEGIN
  UPDATE library_revision SET revision = revision + 1 WHERE singleton = 1;
END;

-- 後から索引が使えるようになった資料も、表示中の検索結果へ反映する。
CREATE TRIGGER library_revision_text_index AFTER UPDATE OF state ON original_index
WHEN NEW.state IS NOT OLD.state AND (NEW.state = 'indexed' OR OLD.state = 'indexed')
BEGIN
  UPDATE library_revision SET revision = revision + 1 WHERE singleton = 1;
END;
CREATE TRIGGER library_revision_semantic_index AFTER UPDATE OF state ON semantic_index
WHEN NEW.state IS NOT OLD.state AND (NEW.state = 'indexed' OR OLD.state = 'indexed')
BEGIN
  UPDATE library_revision SET revision = revision + 1 WHERE singleton = 1;
END;
