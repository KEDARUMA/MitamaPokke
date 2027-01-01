-- 一覧からメモを追加したファイルは、メモに添付した後も単独で表示する。
ALTER TABLE library_items
  ADD COLUMN keep_standalone INTEGER NOT NULL DEFAULT 0 CHECK (keep_standalone IN (0, 1));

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
WHERE (item.keep_standalone = 1 OR (
    item.attachment_only = 0
    AND NOT EXISTS (SELECT 1 FROM note_attachments WHERE attachment_id = item.id)
  ))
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
