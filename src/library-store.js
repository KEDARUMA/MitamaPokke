// 同じ原本を再登録しても、一覧で変更したラベルとゴミ箱の状態は保持する。
export function catalogStatement(db, object, guard = "", bindings = []) {
  return db.prepare(`
    INSERT OR IGNORE INTO library_items (id, file_name, mime_type, size, uploaded_at, attachment_only)
    SELECT ?, ?, ?, ?, ?, ? ${guard && "WHERE " + guard}
  `).bind(object.key, object.customMetadata.fileName, object.customMetadata.mimeType,
    object.size, object.uploaded.getTime(), Number(object.customMetadata.noteAttachment === "staged"), ...bindings);
}

// R2からの削除待ちの間は、原本の再登録や取得を止める。
export async function originalPurgePending(env, id) {
  return Boolean(await env.DB?.prepare("SELECT id FROM library_purge_queue WHERE id = ?").bind(id).first());
}

// ゴミ箱の資料と、有効な参照元がない添付専用の原本を検索候補から外す。
export function searchableOriginal(id) {
  return `NOT EXISTS (
    SELECT 1 FROM library_items AS trashed WHERE trashed.id = ${id} AND trashed.trashed_at IS NOT NULL
  ) AND (
    EXISTS (SELECT 1 FROM library_items AS item WHERE item.id = ${id} AND item.keep_standalone = 1) OR
    EXISTS (
      SELECT 1 FROM note_attachments AS relation
      LEFT JOIN library_items AS parent ON parent.id = relation.note_id
      WHERE relation.attachment_id = ${id} AND parent.trashed_at IS NULL
    ) OR (
      NOT EXISTS (SELECT 1 FROM note_attachments AS relation WHERE relation.attachment_id = ${id})
      AND NOT EXISTS (SELECT 1 FROM library_items AS item WHERE item.id = ${id} AND item.attachment_only = 1)
    )
  )`;
}
