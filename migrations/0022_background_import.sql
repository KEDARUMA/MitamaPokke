-- 取り込みを開始したブラウザーから独立して実行し、停止前のキュー通知を識別する。
ALTER TABLE note_imports ADD COLUMN background_run TEXT;
ALTER TABLE note_imports ADD COLUMN background_pause INTEGER NOT NULL DEFAULT 0;
CREATE INDEX note_imports_background ON note_imports(updated_at) WHERE background_run IS NOT NULL;
