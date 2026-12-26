import { marked } from "marked";
import { getMimeType } from "@zip.js/zip.js/mime-types";
import { extractDocument } from "./document-index.js";
import { entryBytes, IMPORT_ATTACHMENT_LIMIT, openImportZip } from "./import-archive.js";
import { storeImportedNote } from "./imported-notes.js";
import { linkedAssets } from "./markdown-assets.js";
import { isNotionExportDocument } from "./notion-import.js";
import { RequestError, originalId, saveOriginal } from "./originals.js";

// Apple Notesの単体書き出しと、元フォルダーを保ったまままとめたZIPを扱う。
const APPLE_DOCUMENT = /\.(?:md|markdown|pdf)$/i;
const isAppleDocument = (path) => APPLE_DOCUMENT.test(path);

// ZIPに並ぶノートを安定した順で読み取り、履歴に記録された件数から再開する。
export async function* appleNotesItems(env, object, job) {
  if (isAppleDocument(job.file_name)) {
    if (job.cursor > 0) return;
    if (object.size > IMPORT_ATTACHMENT_LIMIT) throw appleSizeError();
    yield { total: 1, async save() {
      const original = await env.ORIGINALS.get(object.key);
      return saveAppleNote(env, job, job.file_name, new Uint8Array(await original.arrayBuffer()), new Map());
    } };
    return;
  }
  const archive = await openImportZip(env, object, (path) => !path.startsWith("__MACOSX/"));
  try {
    const mixed = job.format_candidates && JSON.parse(job.format_candidates).includes("notion");
    const paths = [...archive.entries.keys()].filter((path) =>
      isAppleDocument(path) && (!mixed || !isNotionExportDocument(path))).sort();
    if (!paths.length) throw new RequestError(422, "ZIP内にApple NotesのMarkdownまたはPDFがありません。");
    for (const path of paths.slice(job.cursor)) {
      const entry = archive.entries.get(path);
      if (entry.uncompressedSize > IMPORT_ATTACHMENT_LIMIT) throw appleSizeError();
      yield { total: paths.length, async save() {
        return saveAppleNote(env, job, path, await entryBytes(entry, IMPORT_ATTACHMENT_LIMIT), archive.entries);
      } };
    }
  } finally {
    await archive.close();
  }
}

// 特大の書き出しを読み込み切る前に停止する。
function appleSizeError() {
  return new RequestError(413, "Apple NotesのMarkdown・PDFは1件8 MiBまで取り込めます。");
}

// 同梱添付のバイト列と、元ファイルのMarkdownまたはPDFをそのまま保存する。
async function saveAppleNote(env, job, path, bytes, entries) {
  const hierarchy = path.split("/");
  const fileName = hierarchy.pop();
  const pdf = /\.pdf$/i.test(fileName);
  let title = fileName.replace(APPLE_DOCUMENT, "");
  let links = [];
  let sections;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
  if (pdf) {
    sections = await extractDocument(env, { body: bytes }, "pdf");
  } else {
    let markdown;
    try {
      markdown = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new RequestError(422, "Apple NotesのMarkdownをUTF-8として読み取れません。");
    }
    const heading = marked.lexer(markdown).find((token) => token.type === "heading" && token.depth === 1);
    if (heading?.text.trim()) title = heading.text.trim();
    links = linkedAssets(markdown, path, entries, (asset) => /\.(?:md|markdown)$/i.test(asset));
  }
  if (links.length > 100) throw new RequestError(422, "このApple Notesのメモの添付は100件を超えています。");
  const related = links.map((link) => [link, entries.get(link).signature, entries.get(link).uncompressedSize]);
  const id = await originalId(JSON.stringify(["apple-notes", path, digest, related]));
  return storeImportedNote(env, job, {
    id, fileName, bytes, mimeType: pdf ? "application/pdf" : "text/markdown", sections,
    metadata: { title, path, hierarchy, kind: pdf ? "pdf" : "markdown", ...(pdf ? { textAvailable: sections.length > 0 } : {}) },
    async saveAttachments() {
      const items = [];
      for (const link of links) {
        const resourceId = await originalId("apple-notes:attachment:" + id + ":" + link);
        const asset = await entryBytes(entries.get(link), IMPORT_ATTACHMENT_LIMIT);
        const original = await saveOriginal(env, resourceId, asset, link.split("/").at(-1), getMimeType(link));
        items.push({ id: resourceId, fileName: original.customMetadata.fileName });
      }
      return items;
    },
  });
}
