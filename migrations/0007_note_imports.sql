-- Keepの取り込み履歴と原本への参照を保ったまま、ほかの形式の履歴も管理する。
ALTER TABLE keep_imports RENAME TO note_imports;
ALTER TABLE note_imports ADD COLUMN source TEXT NOT NULL DEFAULT 'google-keep';
ALTER TABLE note_imports ADD COLUMN byte_offset INTEGER NOT NULL DEFAULT 0;

-- 元アプリのページ階層、タグ、日時、添付への参照を保存する。
CREATE TABLE imported_notes (
  id TEXT PRIMARY KEY,
  first_import_id TEXT NOT NULL,
  metadata TEXT NOT NULL
);
