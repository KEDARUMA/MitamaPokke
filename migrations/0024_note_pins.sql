-- ピン留めの日時を本文、ラベル、ゴミ箱と独立して保持する。
ALTER TABLE library_items ADD COLUMN pinned_at INTEGER;

-- ピン留めや解除を別タブの一覧とメモ編集画面へ伝える。
CREATE TRIGGER library_revision_note_pin AFTER UPDATE OF pinned_at ON library_items
WHEN NEW.pinned_at IS NOT OLD.pinned_at
BEGIN
  UPDATE library_revision SET revision = revision + 1 WHERE singleton = 1;
END;
