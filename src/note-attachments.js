import { describeOriginal } from "./originals.js";

// メモの保存と同じD1バッチに添付の関係を含める。
export function attachmentStatements(db, noteId, attachments, guard = "", bindings = []) {
  const statement = db.prepare(
    `INSERT OR IGNORE INTO note_attachments (note_id, attachment_id, path)
     SELECT ?, ?, ? ${guard && "WHERE " + guard}`,
  );
  return attachments.map(({ id, path, fileName }) => statement.bind(noteId, id, path ?? fileName, ...bindings));
}

// 添付が検索に一致したとき、使われているメモをそれぞれ返す。
export async function parentNotes(env, url, attachmentId) {
  if (!env.DB) return {};
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT relation.note_id, document.name, document.updatedAt FROM note_attachments AS relation
     LEFT JOIN library_items AS parent ON parent.id = relation.note_id
     LEFT JOIN current_library_documents AS document ON document.id = relation.note_id
     WHERE relation.attachment_id = ? AND parent.trashed_at IS NULL ORDER BY relation.note_id`,
  ).bind(attachmentId).all();
  const notes = await Promise.all(results.map(async ({ note_id: id, name, updatedAt }) => {
    const note = await env.ORIGINALS.head(id);
    if (!note) return null;
    const format = note.customMetadata?.noteFormat;
    return { ...await describeOriginal(env, url, note), name, updatedAt, ...(format ? { noteFormat: format } : {}) };
  }));
  const references = notes.filter(Boolean);
  return references.length ? { parentNotes: references } : {};
}
