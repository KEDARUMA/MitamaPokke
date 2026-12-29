-- ベクトルの更新ごとに新しいIDを割り当て、古い候補を検索結果に使わない。
ALTER TABLE semantic_passages ADD COLUMN vector_id TEXT;
ALTER TABLE semantic_passages ADD COLUMN vector_synced INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX semantic_passages_vector_id ON semantic_passages (vector_id) WHERE vector_id IS NOT NULL;
CREATE INDEX semantic_passages_vector_pending ON semantic_passages (original_id, position) WHERE vector_synced = 0;

CREATE TABLE vector_deletions (id TEXT PRIMARY KEY);
CREATE TABLE vector_sync_lease (id INTEGER PRIMARY KEY CHECK (id = 1), token TEXT NOT NULL, expires_at INTEGER NOT NULL);

-- 編集・再索引・削除と同じトランザクションで、古いベクトルの削除を予約する。
CREATE TRIGGER remove_replaced_vector
AFTER UPDATE OF vector_id ON semantic_passages
WHEN OLD.vector_id IS NOT NULL AND OLD.vector_id IS NOT NEW.vector_id
BEGIN
  INSERT OR IGNORE INTO vector_deletions VALUES (OLD.vector_id);
END;

CREATE TRIGGER remove_deleted_vector
AFTER DELETE ON semantic_passages
WHEN OLD.vector_id IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO vector_deletions VALUES (OLD.vector_id);
END;
