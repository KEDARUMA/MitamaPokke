-- 自動判定前の保存先と、手動確認が必要なときの候補を保持する。
ALTER TABLE note_imports ADD COLUMN original_key TEXT;
ALTER TABLE note_imports ADD COLUMN format_candidates TEXT;
