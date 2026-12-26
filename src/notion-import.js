import { getMimeType } from "@zip.js/zip.js/mime-types";
import { entryBytes, IMPORT_ATTACHMENT_LIMIT, IMPORT_ZIP_ENTRIES, invalidZip, openImportZip, saveNestedZip } from "./import-archive.js";
import { storeImportedNote } from "./imported-notes.js";
import { linkedAssets } from "./markdown-assets.js";
import { RequestError, originalId, saveOriginal } from "./originals.js";

// エクスポートのページとデータベースを探し、分割ZIPの合計サイズを制限する。
const NOTION_DOCUMENT = /\.(md|csv)$/i;
const PART_NAME = /(?:^|\/)(?:export|notion)[^/]*\.zip$/i;
const NUMBERED_PART = /(?:^|\/)(?:export|notion)[^/]*-part-\d+\.zip$/i;
const PARTS_LIMIT = 256 * 1024 * 1024;
const DOCUMENT_LIMIT = 4 * 1024 * 1024;
const PAGE_ID_SUFFIX = /\s+[a-f\d]{32}(?=(?:_all)?$)/i;

// Notionがページ・データベースの名前に付けるIDを確認する。
export function isNotionExportDocument(path) {
  const name = path.split("/").at(-1);
  return NOTION_DOCUMENT.test(name) && PAGE_ID_SUFFIX.test(name.replace(NOTION_DOCUMENT, ""));
}

// 分割されたワークスペースZIPの候補を見つける。
export function isNotionPart(path) {
  return PART_NAME.test(path);
}

// 通常のZIPと、ワークスペースの分割ZIPを同じ論理フォルダーとして開く。
export async function openNotionArchive(env, object, job) {
  const opened = [await openImportZip(env, object)];
  let entries = opened[0].entries;
  const close = () => Promise.all(opened.map((archive) => archive.close()));
  try {
    const direct = [...entries.keys()].some((path) => NOTION_DOCUMENT.test(path));
    const parts = [...entries].filter(([path]) => direct ? NUMBERED_PART.test(path) : isNotionPart(path));
    if (parts.length) {
      if (parts.length > 32 || parts.reduce((sum, [, part]) => sum + part.uncompressedSize, 0) > PARTS_LIMIT) {
        throw invalidZip();
      }
      entries = direct ? new Map(entries) : new Map();
      for (const [path, entry] of parts.sort(([a], [b]) => a.localeCompare(b))) {
        const key = "note-imports/" + job.id + "/part-" + await originalId(path);
        const part = await saveNestedZip(env, entry, key, PARTS_LIMIT);
        const archive = await openImportZip(env, part);
        opened.push(archive);
        if (direct && ![...archive.entries.keys()].some(isNotionExportDocument)) continue;
        for (const [entryName, item] of archive.entries) {
          const prior = entries.get(entryName);
          if (prior) {
            if (prior.signature === item.signature && prior.uncompressedSize === item.uncompressedSize) continue;
            throw invalidZip();
          }
          if (entries.size >= IMPORT_ZIP_ENTRIES) throw invalidZip();
          entries.set(entryName, item);
        }
      }
    }
    return { entries, close };
  } catch (error) {
    await close();
    throw error;
  }
}

// 混在ZIPを確認して取り込む場合は、識別できたNotionのページに絞る。
export async function* notionItems(env, object, job) {
  const { entries, close } = await openNotionArchive(env, object, job);
  const mixed = job.format_candidates && JSON.parse(job.format_candidates).length > 1;
  try {
    const paths = [...entries.keys()].filter((path) =>
      NOTION_DOCUMENT.test(path) && !path.startsWith("__MACOSX/") && (!mixed || isNotionExportDocument(path))).sort();
    if (!paths.length) throw new RequestError(422, "ZIP内にNotionのMarkdownまたはCSVが見つかりません。");
    for (const path of paths.slice(job.cursor)) {
      yield { total: paths.length, save: () => saveNotionDocument(env, job, entries, path) };
    }
  } finally {
    await close();
  }
}

// NotionのIDを表示名だけから除き、元の階層とファイル名は出典として保持する。
async function saveNotionDocument(env, job, entries, path) {
  const entry = entries.get(path);
  const bytes = await entryBytes(entry, DOCUMENT_LIMIT);
  let content;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new RequestError(422, "NotionのMarkdownまたはCSVをUTF-8として読み取れません。");
  }
  const names = path.split("/");
  const name = names.pop();
  const extension = name.split(".").at(-1).toLowerCase();
  const title = name.slice(0, -(extension.length + 1)).replace(PAGE_ID_SUFFIX, "");
  const hierarchy = names.map((parent) => parent.replace(PAGE_ID_SUFFIX, ""));
  const linked = extension === "md" ? linkedAssets(content, path, entries, (asset) => NOTION_DOCUMENT.test(asset)) : [];
  if (linked.length > 100) throw new RequestError(422, "このNotionページの添付は100件を超えています。");
  const identity = linked.map((asset) => [asset, entries.get(asset).signature, entries.get(asset).uncompressedSize]);
  const id = await originalId(JSON.stringify(["notion", path, content, identity]));
  return storeImportedNote(env, job, {
    id, bytes, fileName: name, mimeType: extension === "md" ? "text/markdown" : "text/csv",
    metadata: { title, path, hierarchy, kind: extension === "md" ? "page" : "database" },
    async saveAttachments() {
      const items = [];
      for (const asset of linked) {
        const attachmentId = await originalId("notion:attachment:" + id + ":" + asset);
        const data = await entryBytes(entries.get(asset), IMPORT_ATTACHMENT_LIMIT);
        const saved = await saveOriginal(env, attachmentId, data, asset.split("/").at(-1), getMimeType(asset));
        items.push({ id: attachmentId, fileName: saved.customMetadata.fileName });
      }
      return items;
    },
  });
}
