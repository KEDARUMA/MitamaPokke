import { getMimeType } from "@zip.js/zip.js/mime-types";
import { extractOneNoteSection } from "./document-index.js";
import { entryBytes, IMPORT_ATTACHMENT_LIMIT, openImportZip } from "./import-archive.js";
import { storeImportedNote } from "./imported-notes.js";
import { RequestError, originalId, saveOriginal } from "./originals.js";

// 取り込み履歴にはアーカイブを保存し、検索結果にはページ本文と元セクションを付ける。
export async function* oneNoteItems(env, object, job) {
  const single = /\.one$/i.test(job.file_name);
  const archive = single ? null : await openImportZip(env, object, (path) =>
    /\.one$/i.test(path) && !/(?:^|\/)(?:__MACOSX|OneNote_RecycleBin)\//i.test(path));
  try {
    const paths = single ? [job.file_name] : [...archive.entries.keys()].sort();
    if (!paths.length) throw new RequestError(422, "ZIP内にOneNoteの.oneセクションが見つかりません。");
    let position = 0;
    for (const path of paths) {
      const entry = archive?.entries.get(path);
      if ((entry?.uncompressedSize ?? object.size) > IMPORT_ATTACHMENT_LIMIT) {
        throw new RequestError(413, "OneNoteは1セクション8 MiBまで取り込めます。");
      }
      const parsed = await loadSection(env, job, path, async () => {
        if (entry) return entryBytes(entry, IMPORT_ATTACHMENT_LIMIT);
        const original = await env.ORIGINALS.get(object.key);
        return new Uint8Array(await original.arrayBuffer());
      });
      const folder = path.split("/");
      const sectionName = folder.pop().replace(/\.one$/i, "");
      const ancestors = [];
      for (const [index, page] of parsed.pages.entries()) {
        const title = page.title.trim() || `ページ ${index + 1}`;
        const level = Math.min(ancestors.length, Math.max(0, page.level - 1));
        ancestors.length = level;
        const hierarchy = [...folder, sectionName || parsed.title, ...ancestors];
        ancestors.push(title);
        if (position++ < job.cursor) continue;
        const displayPage = { ...page, title, hierarchy, path, index };
        yield { save: () => saveOneNotePage(env, job, displayPage, parsed) };
      }
    }
  } finally {
    await archive?.close();
  }
}

// 保存済みZIPを再開するときは、解析済みセクションとその原本を使う。
async function loadSection(env, job, path, read) {
  const key = "note-imports/" + job.id + "/one-v1-" + await originalId(path);
  const existing = await env.ORIGINALS.get(key);
  if (existing) return existing.json();
  const bytes = await read();
  const parsed = await extractOneNoteSection(env, bytes);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
  const sectionFileId = await originalId("onenote:section:" + path + ":" + digest);
  await saveOriginal(env, sectionFileId, bytes, path.split("/").at(-1), "application/octet-stream");
  const result = { ...parsed, sectionFileId };
  await env.ORIGINALS.put(key, JSON.stringify(result), { onlyIf: { etagDoesNotMatch: "*" } });
  return result;
}

// 階層やページ情報を出典として保持し、添付はリンク付きの別原本にする。
async function saveOneNotePage(env, job, page, section) {
  const id = await originalId(JSON.stringify(["onenote", page.path, page.pageId || page.index, page]));
  const searchable = [page.title, page.text,
    page.attachments.length ? "添付: " + page.attachments.map(({ fileName }) => fileName).join(", ") : "",
  ].filter(Boolean).join("\n\n");
  return storeImportedNote(env, job, {
    id, fileName: page.title + ".txt", bytes: new TextEncoder().encode(searchable), mimeType: "text/plain",
    metadata: {
      title: page.title, hierarchy: page.hierarchy, path: page.path, kind: "page",
      createdAt: page.createdAt, updatedAt: page.updatedAt, sectionFileId: section.sectionFileId,
      missingAttachments: page.missingAttachments, warningCount: section.warningCount,
    },
    async saveAttachments() {
      const items = [];
      for (const [index, item] of page.attachments.entries()) {
        const attachmentId = await originalId("onenote:attachment:" + id + ":" + index);
        const bytes = Uint8Array.fromBase64(item.data);
        if (bytes.length > IMPORT_ATTACHMENT_LIMIT) throw new RequestError(413, "OneNoteの添付は1件8 MiBまでです。");
        const file = await saveOriginal(env, attachmentId, bytes, item.fileName, getMimeType(item.fileName));
        items.push({ id: attachmentId, fileName: file.customMetadata.fileName });
      }
      return items;
    },
  });
}
