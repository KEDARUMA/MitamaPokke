-- 編集後の本文を原本とは別に保存し、メモのIDと添付関係を保つ。
CREATE TABLE note_edits (
  original_id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('text', 'markdown', 'html')),
  body TEXT NOT NULL,
  search_text TEXT NOT NULL,
  size INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE VIEW current_library_documents AS
SELECT document.id, document.fileName, document.name, document.createdAt, document.labels, document.trashedAt,
  coalesce(edit.updated_at, document.updatedAt) AS updatedAt,
  document.size - CASE WHEN edit.original_id IS NULL THEN 0 ELSE item.size - edit.size END AS size,
  CASE edit.format WHEN 'text' THEN 'text/plain' WHEN 'markdown' THEN 'text/markdown'
    WHEN 'html' THEN 'text/html' ELSE document.mimeType END AS mimeType
FROM library_documents AS document
JOIN library_items AS item ON item.id = document.id
LEFT JOIN note_edits AS edit ON edit.original_id = document.id;
