-- 原本の意味索引は、既存の部分一致索引とは別に進捗を保持する。
CREATE TABLE semantic_index (
  original_id TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('pending', 'processing', 'indexed', 'skipped', 'failed')),
  updated_at INTEGER NOT NULL,
  run_token TEXT,
  next_position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE semantic_passages (
  original_id TEXT NOT NULL REFERENCES semantic_index(original_id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  excerpt TEXT NOT NULL,
  embedding TEXT NOT NULL,
  PRIMARY KEY (original_id, position)
);
