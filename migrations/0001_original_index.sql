-- 原本ごとの索引処理状態と、実行中の処理を識別するトークン。
CREATE TABLE original_index (
  original_id TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('pending', 'processing', 'indexed', 'skipped', 'failed')),
  updated_at INTEGER NOT NULL,
  run_token TEXT
);

-- 長い本文を分割して保存する。本文は原本とは独立して再構築できる。
CREATE TABLE original_text (
  original_id TEXT NOT NULL REFERENCES original_index(original_id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (original_id, position)
);
