// 同じ原本を再登録しても、一覧で変更したラベルとゴミ箱の状態は保持する。
export function catalogStatement(db, object, guard = "", bindings = []) {
  return db.prepare(`
    INSERT OR IGNORE INTO library_items (id, file_name, mime_type, size, uploaded_at)
    SELECT ?, ?, ?, ?, ? ${guard && "WHERE " + guard}
  `).bind(object.key, object.customMetadata.fileName, object.customMetadata.mimeType,
    object.size, object.uploaded.getTime(), ...bindings);
}

// ゴミ箱の資料と、参照元がすべてゴミ箱にある添付を検索候補から外す。
export function searchableOriginal(id) {
  return `NOT EXISTS (
    SELECT 1 FROM library_items AS trashed WHERE trashed.id = ${id} AND trashed.trashed_at IS NOT NULL
  ) AND (
    NOT EXISTS (SELECT 1 FROM note_attachments AS relation WHERE relation.attachment_id = ${id})
    OR EXISTS (
      SELECT 1 FROM note_attachments AS relation
      LEFT JOIN library_items AS parent ON parent.id = relation.note_id
      WHERE relation.attachment_id = ${id} AND parent.trashed_at IS NULL
    )
  )`;
}
