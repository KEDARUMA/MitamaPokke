import { describeOriginal, saveOriginal } from "./originals.js";
import { attachmentStatements } from "./note-attachments.js";

// 同じノートやページが見つかったら、初回に保存した原本と添付を使う。
export async function storeImportedNote(env, job, note) {
  const existing = await env.DB.prepare("SELECT first_import_id, metadata FROM imported_notes WHERE id = ?")
    .bind(note.id).first();
  if (existing) {
    const original = await env.ORIGINALS.head(note.id);
    if (!original) throw new Error("保存済みの原本が見つかりません。");
    return { original, attachments: JSON.parse(existing.metadata).attachments, duplicate: existing.first_import_id !== job.id };
  }
  const attachments = await note.saveAttachments();
  const searchTextKey = note.sections ? "imported-note-text/" + note.id : "";
  if (searchTextKey) await env.ORIGINALS.put(searchTextKey, JSON.stringify(note.sections), { onlyIf: { etagDoesNotMatch: "*" } });
  const metadata = searchTextKey ? { source: job.source, searchTextKey } : { source: job.source };
  const original = await saveOriginal(env, note.id, note.bytes, note.fileName, note.mimeType, metadata);
  const [saved] = await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO imported_notes (id, first_import_id, metadata) VALUES (?, ?, ?)")
      .bind(note.id, job.id, JSON.stringify({ ...note.metadata, attachments })),
    ...attachmentStatements(env.DB, note.id, attachments),
  ]);
  return { original, attachments, duplicate: saved.meta.changes === 0 };
}

// PDFの原本を変換せず、保存したページ別テキストを索引化に再利用する。
export async function readImportedSections(env, object) {
  const edit = await env.DB.prepare("SELECT search_text FROM note_edits WHERE original_id = ?").bind(object.key).first();
  if (edit) return [{ text: edit.search_text }];
  const key = object.customMetadata?.searchTextKey;
  if (!key) return null;
  const derived = await env.ORIGINALS.get(key);
  if (!derived) throw new Error("参照ページの抽出データが見つかりません。");
  return derived.json();
}

// 添付には通常の原本と同じ期限付きリンクを付ける。
async function attachmentLinks(env, url, attachments) {
  return Promise.all(attachments.map(async ({ id, fileName }) => {
    const attachment = await env.ORIGINALS.head(id);
    return attachment ? describeOriginal(env, url, attachment) : { id, fileName };
  }));
}

// Keep連携で返している従来のキーと、新形式の出典情報を提供する。
export async function importReference(env, url, object, expanded = false) {
  const source = object.customMetadata?.source;
  if (source === "google-keep") {
    const row = await env.DB.prepare("SELECT metadata FROM keep_notes WHERE id = ?").bind(object.key).first();
    if (!row) return {};
    const { checklist, attachments, ...summary } = JSON.parse(row.metadata);
    if (!expanded) return { keep: summary };
    return { keep: { ...summary, checklist, attachments: await attachmentLinks(env, url, attachments) } };
  }
  if (!["evernote", "notion", "apple-notes", "onenote"].includes(source)) return {};
  const row = await env.DB.prepare("SELECT metadata FROM imported_notes WHERE id = ?").bind(object.key).first();
  if (!row) return {};
  const { attachments, sectionFileId, ...metadata } = JSON.parse(row.metadata);
  const details = expanded ? { attachments: await attachmentLinks(env, url, attachments) } : {};
  if (expanded && sectionFileId) {
    const section = await env.ORIGINALS.head(sectionFileId);
    if (section) details.sourceFile = await describeOriginal(env, url, section);
  }
  return { sourceNote: { source, ...metadata, ...details } };
}
