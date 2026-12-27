import { getMimeType } from "@zip.js/zip.js/mime-types";
import { entryBytes, entryPath, IMPORT_ATTACHMENT_LIMIT, invalidZip, openImportZip } from "./import-archive.js";
import { RequestError, originalId, saveOriginal } from "./originals.js";
import { attachmentStatements } from "./note-attachments.js";

// Keepの正本はGoogle TakeoutのメモJSONから読み取る。
const MAX_NOTE_BYTES = 1024 * 1024;
const MAX_ATTACHMENTS = 50;
const KEEP_DIRECTORY = /(?:^|\/)(?:Keep|Google Keep)\//i;

// TakeoutのKeepディレクトリにあるメモJSONを読む。
export function isKeepNotePath(path) {
  return KEEP_DIRECTORY.test(path) && /\.json$/i.test(path);
}

// PIDやタイトルに依存せず、Keepの日時を必須項目として確認する。
export function isKeepNote(value) {
  return Boolean(value && Number.isSafeInteger(value.createdTimestampUsec)
    && Number.isSafeInteger(value.userEditedTimestampUsec));
}

// ZIPの名前順を再開時の処理順として使う。
export async function* keepItems(env, object, job) {
  const archive = await openImportZip(env, object, (path) => KEEP_DIRECTORY.test(path));
  try {
    const paths = [...archive.entries.keys()].filter(isKeepNotePath).sort();
    if (!paths.length) throw new RequestError(422, "ZIP内にGoogle KeepのメモJSONがありません。");
    for (const path of paths.slice(job.cursor)) {
      yield { total: paths.length, save: () => storeKeepNote(env, archive, path, job.id) };
    }
  } finally {
    await archive.close();
  }
}

// Keep形式のJSONを判定し、ゴミ箱にあるメモは添付も読まずに除外する。
async function readNote(entry) {
  try {
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(await entryBytes(entry, MAX_NOTE_BYTES));
    const note = JSON.parse(raw);
    if (!isKeepNote(note)) throw invalidZip();
    return { raw, note };
  } catch {
    throw invalidZip();
  }
}

// ZIPのパスと内容を基に原本IDを付け、同じメモと添付の再保存を防ぐ。
async function storeKeepNote(env, archive, path, importId) {
  const { raw, note } = await readNote(archive.entries.get(path));
  if (note.isTrashed === true) return null;
  const id = await originalId("keep:note:" + path + "\n" + raw);
  const existing = await env.DB.prepare("SELECT first_import_id, metadata FROM keep_notes WHERE id = ?").bind(id).first();
  if (existing) {
    const original = await env.ORIGINALS.head(id);
    if (!original) throw new Error("保存済みメモの原本が見つかりません。");
    return { original, attachments: JSON.parse(existing.metadata).attachments, duplicate: existing.first_import_id !== importId };
  }
  const title = typeof note.title === "string" ? note.title : "";
  const body = typeof note.textContent === "string" ? note.textContent : "";
  const labels = (note.labels ?? []).map(({ name }) => name).filter((name) => typeof name === "string");
  const checklist = (note.listContent ?? []).map(({ text, isChecked }) => ({
    text: typeof text === "string" ? text : "", isChecked: isChecked === true,
  }));
  const attachments = [];
  const inputs = note.attachments ?? [];
  if (!Array.isArray(inputs) || inputs.length > MAX_ATTACHMENTS) throw invalidZip();
  const directory = path.slice(0, path.lastIndexOf("/") + 1);
  for (const item of inputs) {
    const relative = entryPath(item.filePath);
    const entry = archive.entries.get(directory + relative) ?? archive.entries.get(relative);
    if (!entry) throw new RequestError(422, "Keepのメモが参照する添付ファイルがZIP内にありません。");
    const attachmentId = await originalId("keep:attachment:" + id + ":" + relative);
    const fileName = relative.split("/").at(-1);
    const bytes = await entryBytes(entry, IMPORT_ATTACHMENT_LIMIT);
    const type = item.mimetype ?? item.mimeType ?? getMimeType(fileName);
    await saveOriginal(env, attachmentId, bytes, fileName, typeof type === "string" ? type : null);
    attachments.push({ id: attachmentId, fileName });
  }
  const metadata = {
    title, labels, checklist, attachments,
    createdTimestampUsec: note.createdTimestampUsec,
    userEditedTimestampUsec: note.userEditedTimestampUsec,
    isPinned: note.isPinned === true,
    isArchived: note.isArchived === true,
  };
  const text = [
    title, body, ...checklist.map(({ text, isChecked }) => (isChecked ? "[x] " : "[ ] ") + text),
    labels.length ? "ラベル: " + labels.join(", ") : "",
    attachments.length ? "添付: " + attachments.map(({ fileName }) => fileName).join(", ") : "",
  ].filter(Boolean).join("\n\n");
  const original = await saveOriginal(env, id, new TextEncoder().encode(text),
    (title.trim() || "Google Keep メモ") + ".txt", "text/plain", { source: "google-keep" });
  const [saved] = await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO keep_notes (id, first_import_id, metadata) VALUES (?, ?, ?)")
      .bind(id, importId, JSON.stringify(metadata)),
    ...attachmentStatements(env.DB, id, attachments),
  ]);
  return { original, attachments, duplicate: saved.meta.changes === 0 };
}
