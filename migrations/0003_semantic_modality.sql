-- 既存の索引はすべてテキストとして扱う。
ALTER TABLE semantic_passages
ADD COLUMN modality TEXT NOT NULL DEFAULT 'text' CHECK (modality IN ('text', 'image'));
