-- 原本の一覧用情報と、ユーザーが変更できるラベル・ゴミ箱の状態。
CREATE TABLE library_items (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  uploaded_at INTEGER NOT NULL,
  labels_override TEXT,
  trashed_at INTEGER
);

-- 既存の原本をR2から順次拾い、再開位置を保存する。
CREATE TABLE library_sync (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  cursor TEXT,
  complete INTEGER NOT NULL DEFAULT 0
);

INSERT INTO library_sync (singleton) VALUES (1);

CREATE INDEX imported_notes_section_file ON imported_notes (json_extract(metadata, '$.sectionFileId'));

-- 一覧には親メモと単独ファイルを出し、メモのサイズには添付を合算する。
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
WHERE NOT EXISTS (SELECT 1 FROM note_attachments WHERE attachment_id = item.id)
  AND NOT EXISTS (SELECT 1 FROM imported_notes WHERE json_extract(metadata, '$.sectionFileId') = item.id);
