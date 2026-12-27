-- メモから添付へ、添付から参照元のメモへたどる。
CREATE TABLE note_attachments (
  note_id TEXT NOT NULL,
  attachment_id TEXT NOT NULL,
  path TEXT NOT NULL,
  PRIMARY KEY (note_id, path, attachment_id)
);

CREATE INDEX note_attachments_by_attachment ON note_attachments (attachment_id, note_id);

INSERT OR IGNORE INTO note_attachments (note_id, attachment_id, path)
SELECT keep_notes.id, json_extract(attachment.value, '$.id'), json_extract(attachment.value, '$.fileName')
FROM keep_notes, json_each(keep_notes.metadata, '$.attachments') AS attachment;

INSERT OR IGNORE INTO note_attachments (note_id, attachment_id, path)
SELECT imported_notes.id, json_extract(attachment.value, '$.id'), json_extract(attachment.value, '$.fileName')
FROM imported_notes, json_each(imported_notes.metadata, '$.attachments') AS attachment;
