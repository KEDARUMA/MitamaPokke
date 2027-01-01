import { RequestError } from "./originals.js";

// 一覧のページ数に依存せず、D1とR2の操作をそれぞれ一定件数に分ける。
const TRASH_BATCH_SIZE = 24;
const ORIGINAL_BATCH_SIZE = 100;
const LEASE_MS = 10 * 60 * 1000;

// 初回の削除要求までにゴミ箱にあった資料を削除し、残りがある場合は同じ期限を返す。
export async function emptyLibraryTrash(env, params) {
  const now = Date.now();
  const before = params.has("before") ? Number(params.get("before")) : now;
  if (!Number.isSafeInteger(before) || before <= 0 || before > now) {
    throw new RequestError(400, "削除対象の日時を確認してください。");
  }
  const token = crypto.randomUUID();
  const db = env.DB;
  const lease = await db.prepare(`
    INSERT INTO library_purge_lease VALUES (1, ?, ?)
    ON CONFLICT (singleton) DO UPDATE SET token = excluded.token, expires_at = excluded.expires_at
    WHERE library_purge_lease.expires_at <= ?
  `).bind(token, now + LEASE_MS, now).run();
  if (!lease.meta.changes) throw new RequestError(409, "ゴミ箱を空にする処理がすでに進行中です。");

  try {
    const targets = db.prepare(`
      SELECT id FROM library_documents WHERE trashedAt <= ? ORDER BY trashedAt, id LIMIT ?
    `).bind(before, TRASH_BATCH_SIZE);
    if (!await db.prepare("SELECT id FROM library_purge_queue LIMIT 1").first()) {
      const { results } = await targets.all();
      if (results.length) await queueTrashBatch(db, results.map(({ id }) => id), before);
    }
    const { results: originals } = await db.prepare("SELECT id FROM library_purge_queue ORDER BY id LIMIT ?")
      .bind(ORIGINAL_BATCH_SIZE).all();
    const ids = originals.map(({ id }) => id);
    if (ids.length) {
      await env.ORIGINALS.delete(ids);
      await db.prepare("DELETE FROM library_purge_queue WHERE id IN (SELECT value FROM json_each(?))")
        .bind(JSON.stringify(ids)).run();
    }
    const remaining = await db.prepare("SELECT id FROM library_purge_queue LIMIT 1").first() || await targets.first();
    return { before, more: Boolean(remaining) };
  } finally {
    await db.prepare("DELETE FROM library_purge_lease WHERE singleton = 1 AND token = ?").bind(token).run();
  }
}

// 参照の解除と索引の削除を同じトランザクションで行い、原本だけを後から削除する。
async function queueTrashBatch(db, ids, before) {
  const selected = `SELECT id FROM library_items
    WHERE id IN (SELECT value FROM json_each(?)) AND trashed_at <= ?`;
  const selection = [JSON.stringify(ids), before];
  const queued = "SELECT id FROM library_purge_queue";
  await db.batch([
    db.prepare(`
      INSERT OR IGNORE INTO library_purge_queue (id)
      WITH selected AS (${selected}), candidates AS (
        SELECT id FROM selected
        UNION
        SELECT relation.attachment_id FROM note_attachments AS relation
        JOIN library_items AS child ON child.id = relation.attachment_id
        WHERE relation.note_id IN (SELECT id FROM selected)
          AND child.keep_standalone = 0 AND child.trashed_at IS NULL
      )
      SELECT id FROM candidates
      WHERE NOT EXISTS (
        SELECT 1 FROM note_attachments WHERE attachment_id = candidates.id AND note_id NOT IN (SELECT id FROM selected)
      ) AND NOT EXISTS (
        SELECT 1 FROM imported_notes WHERE json_extract(metadata, '$.sectionFileId') = candidates.id
      )
    `).bind(...selection),
    db.prepare(`DELETE FROM note_attachments WHERE note_id IN (${selected})`).bind(...selection),
    db.prepare(`
      UPDATE library_items SET trashed_at = NULL, attachment_only = 1, keep_standalone = 0
      WHERE id IN (${selected}) AND id NOT IN (${queued})
    `).bind(...selection),
    db.prepare(`DELETE FROM keep_notes WHERE id IN (${queued})`),
    db.prepare(`DELETE FROM imported_notes WHERE id IN (${queued})`),
    db.prepare(`DELETE FROM note_edits WHERE original_id IN (${queued})`),
    db.prepare(`DELETE FROM search_source_chunks WHERE original_id IN (${queued})`),
    db.prepare(`DELETE FROM original_index WHERE original_id IN (${queued})`),
    db.prepare(`DELETE FROM semantic_index WHERE original_id IN (${queued})`),
    db.prepare(`DELETE FROM library_items WHERE id IN (${queued})`),
  ]);
}
