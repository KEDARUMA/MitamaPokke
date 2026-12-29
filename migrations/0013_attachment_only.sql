-- 参照元がなくなっても、添付専用の原本を単独資料として扱わない。
ALTER TABLE library_items
  ADD COLUMN attachment_only INTEGER NOT NULL DEFAULT 0 CHECK (attachment_only IN (0, 1));

UPDATE library_items SET attachment_only = 1
WHERE id IN (SELECT attachment_id FROM note_attachments);

-- 取り込みなどの既存ルートで登録した添付も、取り外し時に由来を保持する。
CREATE TRIGGER retain_removed_attachment_origin
AFTER DELETE ON note_attachments
BEGIN
  UPDATE library_items SET attachment_only = 1
  WHERE id = OLD.attachment_id AND attachment_only = 0;
END;

-- 紐づけがすでに外れた原本は、R2に残る添付用のメタデータから同期し直す。
UPDATE library_sync SET cursor = NULL, complete = 0 WHERE singleton = 1;

DROP VIEW current_library_documents;
DROP VIEW library_documents;

CREATE VIEW library_documents AS
SELECT item.id, item.file_name AS fileName, item.mime_type AS mimeType,
  coalesce(nullif(json_extract(keep.metadata, '$.title'), ''),
           nullif(json_extract(imported.metadata, '$.title'), ''), item.file_name) AS name,
  coalesce(json_extract(keep.metadata, '$.createdTimestampUsec') / 1000,
           cast(unixepoch(json_extract(imported.metadata, '$.createdAt'), 'subsec') * 1000 AS INTEGER),
           item.uploaded_at) AS createdAt,
  coalesce(json_extract(keep.metadata, '$.userEditedTimestampUsec') / 1000,
           cast(unixepoch(json_extract(imported.metadata, '$.updatedAt'), 'subsec') * 1000 AS INTEGER),
           json_extract(keep.metadata, '$.createdTimestampUsec') / 1000,
           cast(unixepoch(json_extract(imported.metadata, '$.createdAt'), 'subsec') * 1000 AS INTEGER),
           item.uploaded_at) AS updatedAt,
  coalesce(item.labels_override, json_extract(keep.metadata, '$.labels'),
           json_extract(imported.metadata, '$.tags'), '[]') AS labels,
  item.size + coalesce((
    SELECT sum(child.size) FROM note_attachments AS relation
    JOIN library_items AS child ON child.id = relation.attachment_id WHERE relation.note_id = item.id
  ), 0) AS size,
  item.trashed_at AS trashedAt
FROM library_items AS item
LEFT JOIN keep_notes AS keep ON keep.id = item.id
LEFT JOIN imported_notes AS imported ON imported.id = item.id
WHERE item.attachment_only = 0
  AND NOT EXISTS (SELECT 1 FROM note_attachments WHERE attachment_id = item.id)
  AND NOT EXISTS (SELECT 1 FROM imported_notes WHERE json_extract(metadata, '$.sectionFileId') = item.id);

CREATE VIEW current_library_documents AS
SELECT document.id, document.fileName, document.name, document.createdAt, document.labels, document.trashedAt,
  coalesce(edit.updated_at, document.updatedAt) AS updatedAt,
  document.size - CASE WHEN edit.original_id IS NULL THEN 0 ELSE item.size - edit.size END AS size,
  CASE edit.format WHEN 'text' THEN 'text/plain' WHEN 'markdown' THEN 'text/markdown'
    WHEN 'html' THEN 'text/html' ELSE document.mimeType END AS mimeType
FROM library_documents AS document
JOIN library_items AS item ON item.id = document.id
LEFT JOIN note_edits AS edit ON edit.original_id = document.id;
