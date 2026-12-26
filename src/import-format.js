import { entryBytes, IMPORT_ATTACHMENT_LIMIT, openImportZip } from "./import-archive.js";
import { isKeepNote, isKeepNotePath } from "./keep-archive.js";
import { isNotionExportDocument, isNotionPart, openNotionArchive } from "./notion-import.js";

// 各形式のサンプルを順に調べ、ZIP全体の展開とネットワークへの送信を避ける。
const CHECK_LIMIT = 12;
const ONENOTE_FILE_TYPE = "e4525c7b8cd8a74daeb15378d02996d3";
const PLAINTEXT_PDF_LIMIT = 2 * 1024 * 1024;

// 判定材料にならない単体ファイルは飛ばして、別の項目を確認する。
async function matches(files, limit, classify) {
  let checked = 0;
  for (const [, entry] of files) {
    if (entry.encrypted || entry.uncompressedSize > limit) continue;
    if (++checked > CHECK_LIMIT) break;
    try {
      if (classify(await entryBytes(entry, limit))) return true;
    } catch {
      // 理解できない項目を根拠に形式を決めない。
    }
  }
  return false;
}

// PDFの情報辞書にApple Notesの作成元があるときだけ、形式の根拠にする。
function isAppleNotesPdf(bytes) {
  const text = new TextDecoder("latin1").decode(bytes);
  if (!text.startsWith("%PDF-")) return false;
  const info = Array.from(text.matchAll(/\/Info\s+(\d+)\s+(\d+)\s+R\b/g)).at(-1);
  if (!info) return false;
  const dictionary = new RegExp(`(?:^|\\s)${info[1]}\\s+${info[2]}\\s+obj\\s*<<([\\s\\S]{0,16384}?)>>`).exec(text)?.[1];
  if (!dictionary) return false;
  return /\/Creator\s*\((?:Apple Notes|com\.apple\.Notes)\)/i.test(dictionary)
    || (/\/Creator\s*\(Notes\)/i.test(dictionary) && /\/Producer\s*\([^)]*Quartz PDFContext[^)]*\)/i.test(dictionary));
}

// 外側のファイル名ではなく、内部の形式固有の目印を候補として集める。
export async function detectImportSources(env, object, job) {
  const archive = await openImportZip(env, object, (path) => !path.startsWith("__MACOSX/"));
  try {
    const files = [...archive.entries];
    const sources = [];
    if (await matches(files.filter(([path]) => isKeepNotePath(path)), 1024 * 1024, (bytes) =>
      isKeepNote(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))),
    )) sources.push("google-keep");
    if (await matches(files.filter(([path]) => /\.one$/i.test(path)
      && !/(?:^|\/)OneNote_RecycleBin\//i.test(path)), IMPORT_ATTACHMENT_LIMIT,
    (bytes) => bytes.subarray(0, 16).toHex() === ONENOTE_FILE_TYPE)) sources.push("onenote");
    if (files.some(([path]) => isNotionExportDocument(path))) {
      sources.push("notion");
    } else if (files.some(([path]) => isNotionPart(path))) {
      const notion = await openNotionArchive(env, object, job);
      try {
        if ([...notion.entries.keys()].some(isNotionExportDocument)) sources.push("notion");
      } finally {
        await notion.close();
      }
    }
    if (await matches(files.filter(([path]) => /\.pdf$/i.test(path)), PLAINTEXT_PDF_LIMIT, isAppleNotesPdf)) {
      sources.push("apple-notes");
    }
    return sources;
  } finally {
    await archive.close();
  }
}
