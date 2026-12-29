-- 再索引に使う抽出結果も、原本とは分けてD1に保存する。
CREATE TABLE search_source_chunks (
  original_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY (original_id, position)
);

-- 抜粋とは別に、説明文や文字起こしの全文を部分一致に使う。
ALTER TABLE semantic_passages ADD COLUMN search_text TEXT;
ALTER TABLE semantic_index ADD COLUMN content_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE semantic_index ADD COLUMN error TEXT;

-- ファイル名やラベルが変わったら、処理中の古い索引も無効にする。
CREATE TRIGGER invalidate_search_metadata
AFTER UPDATE OF file_name, labels_override ON library_items
WHEN OLD.file_name IS NOT NEW.file_name OR OLD.labels_override IS NOT NEW.labels_override
BEGIN
  INSERT INTO semantic_index (original_id, state, updated_at) VALUES (NEW.id, 'pending', unixepoch('subsec') * 1000)
  ON CONFLICT (original_id) DO UPDATE SET state = 'pending', updated_at = excluded.updated_at,
    next_position = 0, run_token = NULL, error = NULL;
END;
