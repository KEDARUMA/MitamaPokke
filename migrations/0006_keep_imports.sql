-- ZIPの保存状況と、再開に必要なメモの処理位置を保持する。
CREATE TABLE keep_imports (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('uploading', 'queued', 'processing', 'complete', 'failed')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  total INTEGER,
  cursor INTEGER NOT NULL DEFAULT 0,
  imported INTEGER NOT NULL DEFAULT 0,
  duplicates INTEGER NOT NULL DEFAULT 0,
  trashed INTEGER NOT NULL DEFAULT 0,
  run_token TEXT,
  error TEXT
);

-- 保存済み原本とKeepの状態や添付の対応を保持する。
CREATE TABLE keep_notes (
  id TEXT PRIMARY KEY,
  first_import_id TEXT NOT NULL,
  metadata TEXT NOT NULL
);
