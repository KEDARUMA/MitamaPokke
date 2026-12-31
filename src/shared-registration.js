import { originalId, originalMetadata, readBounded, readOriginal, RequestError, saveOriginal, storeOriginal } from "./originals.js";
import { saveWebNote } from "./web-notes.js";
import { checkWebUploadSize } from "./web-uploads.js";
import { createShareDraft } from "./share-composer.js";
import { NOTE_MIME_TYPES } from "./document-view.js";
import { supportedLocale } from "./locale.js";
import { translate } from "./web/messages.js";

// iPhoneがファイル名を渡さなかった場合に使う拡張子。
const SHARED_FILE_EXTENSIONS = new Map([
  ["image/jpeg", "jpg"], ["image/png", "png"], ["image/gif", "gif"], ["image/webp", "webp"],
  ["image/heic", "heic"], ["image/heif", "heif"], ["image/avif", "avif"], ["image/bmp", "bmp"],
  ["application/pdf", "pdf"], ["text/plain", "txt"], ["video/quicktime", "mov"], ["video/mp4", "mp4"],
]);

// 形式が通知されない場合は、原本を消費せず先頭の識別子だけを読む。
async function sharedFilePrefix(request) {
  const reader = request.clone().body.getReader();
  const prefix = new Uint8Array(16);
  let offset = 0;
  try {
    while (offset < prefix.length) {
      const { value, done } = await reader.read();
      if (done) break;
      const part = value.subarray(0, prefix.length - offset);
      prefix.set(part, offset);
      offset += part.length;
    }
    return prefix.subarray(0, offset);
  } finally {
    // 元のストリームを保存に使うため、分岐のキャンセル完了を待たない。
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// 汎用MIME型で共有されることがある画像とPDFの形式を判別する。
function sharedFileMime(prefix) {
  const text = new TextDecoder("latin1").decode(prefix);
  if (prefix[0] === 0xff && prefix[1] === 0xd8 && prefix[2] === 0xff) return "image/jpeg";
  if (prefix[0] === 0x89 && text.slice(1, 8) === "PNG\r\n\x1a\n") return "image/png";
  if (/^GIF8[79]a/.test(text)) return "image/gif";
  if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "image/webp";
  if (text.startsWith("%PDF-")) return "application/pdf";
  if (text.slice(4, 8) === "ftyp") {
    const brand = text.slice(8, 12);
    if (brand === "avif" || brand === "avis") return "image/avif";
    if (/^hei[cxms]$|^hev[cxms]$/.test(brand)) return "image/heic";
    if (brand === "mif1" || brand === "msf1") return "image/heif";
  }
  return "application/octet-stream";
}

// 共有メモの短い指示や本文をJSONとして受け取る。
async function readSharedText(request) {
  const type = request.headers.get("content-type")?.split(";", 1)[0];
  if (type !== "application/json") throw new RequestError(415, "共有メモはJSONで送信してください。");
  const bytes = await readBounded(request.body, 1024 ** 2);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new RequestError(400, "共有メモを読み取れませんでした。");
  }
}

// 共有された本文と、受信済みの添付を通常のメモ登録に渡す。
export function saveSharedNote(request, env, content, attachments = [], labels = "", format = "text", locale = "ja") {
  if (!content && !attachments.length) throw new RequestError(400, "共有するURLまたは文章を指定してください。");
  const form = new FormData();
  const extension = { text: "txt", markdown: "md", html: "html" }[format];
  const attachmentText = translate(locale, "添付ファイル");
  const body = content || (format === "html" ? "<p>" + attachmentText + "</p>" : attachmentText);
  form.set("format", format);
  form.set("editor", format === "text" ? "1" : "source");
  form.set("body", new Blob([body], { type: NOTE_MIME_TYPES[format] }), translate(locale, "共有メモ") + "." + extension);
  if (labels.trim()) form.set("labels", labels);
  for (const id of attachments) form.append("uploadedAttachment", id);
  return saveWebNote(new Request(request.url, { method: "POST", body: form }), env);
}

// ファイル名と形式を補い、原本は既存の上限で読み取る。
async function readSharedFile(request, env, iphone) {
  let mimeType = request.headers.get("content-type");
  const declaredType = mimeType?.split(";", 1)[0].trim().toLowerCase();
  let fileName;
  try {
    fileName = decodeURIComponent(request.headers.get("x-file-name") ?? "");
  } catch {
    throw new RequestError(400, "共有ファイル名をURLエンコードしてください。");
  }
  const needsName = !fileName.trim();
  if (needsName && !iphone) {
    throw new RequestError(400, "共有ファイル名または登録識別子を確認してください。");
  }
  const length = request.headers.get("content-length");
  const size = Number(length);
  if (!request.body || (length !== null && (!Number.isSafeInteger(size) || size <= 0))) {
    throw new RequestError(400, "共有ファイルに内容がありません。");
  }
  if (length !== null) checkWebUploadSize(env, size);
  let body = length === null ? await readOriginal(request) : request.body;
  if (length === null) {
    if (!body.byteLength) throw new RequestError(400, "共有ファイルに内容がありません。");
    checkWebUploadSize(env, body.byteLength);
  }
  if (needsName) {
    mimeType = declaredType;
    if (!mimeType || mimeType === "application/octet-stream") {
      const prefix = length === null ? body.subarray(0, 16) : await sharedFilePrefix(request);
      mimeType = sharedFileMime(prefix);
      if (length !== null) body = request.body.pipeThrough(new FixedLengthStream(size));
    }
    const extension = SHARED_FILE_EXTENSIONS.get(mimeType) ?? "bin";
    const locale = supportedLocale(request.headers.get("X-Mitamapokke-Locale")) ?? "ja";
    const name = translate(locale, mimeType.startsWith("image/") ? "共有画像" : "共有ファイル");
    fileName = name + "." + extension;
  }
  return { body, fileName, mimeType };
}

// 従来の共有先は、送られたURL・文章または単体ファイルをそのまま登録する。
export async function saveSharedItem(request, env, iphone = false) {
  const type = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (!request.headers.has("x-file-name") && (!iphone || type === "application/json")) {
    const data = await readSharedText(request);
    const { note } = await saveSharedNote(request, env, sharedText(data?.text));
    return note;
  }
  const shareId = request.headers.get("x-share-id");
  if (shareId !== null && !/^[\w:-]{1,80}$/.test(shareId)) {
    throw new RequestError(400, "共有ファイル名または登録識別子を確認してください。");
  }
  const { body, fileName, mimeType } = await readSharedFile(request, env, iphone);
  const id = await originalId(shareId && "mobile-share:" + shareId);
  return saveOriginal(env, id, body, fileName, mimeType);
}

// 共有メモの本文として使える値だけを取り出す。
function sharedText(value) {
  return typeof value === "string" ? value.trim() : "";
}

// 同じ送信内の再試行では同じ添付IDを使い、別の送信の添付とは区別する。
async function sharedAttachmentId(batch, part) {
  if (!/^[a-f0-9]{32}$/.test(batch ?? "") || !Number.isInteger(part) || part < 1 || part > 12) {
    throw new RequestError(400, "添付は1件から12件まで指定できます。");
  }
  return (await originalId(`shortcut-note:${batch}:${part}`)).slice(0, 32);
}

// macOSが渡すファイルURLから末尾の名前だけを取り出し、メモの添付名に整える。
function sharedNoteFileName(fileName, mimeType) {
  const url = URL.parse(fileName);
  let name = fileName;
  if (url?.protocol === "file:") {
    name = url.pathname.split("/").at(-1);
    try {
      name = decodeURIComponent(name);
    } catch {
      // ファイルURLの末尾をデコードできない場合は、受信した表記を使う。
    }
  }
  const safeName = originalMetadata(name.replaceAll(":", "_"), mimeType).fileName.trim();
  return !safeName || [".", ".."].includes(safeName) ? "共有ファイル" : safeName;
}

// ファイルを受信してから、まとめて一件のメモとして確定する。
export async function saveShortcutNote(request, env, mode) {
  if (mode === "attachment") {
    const id = await sharedAttachmentId(request.headers.get("x-share-batch"), Number(request.headers.get("x-share-part")));
    const { body, fileName, mimeType } = await readSharedFile(request, env, true);
    const attachmentName = sharedNoteFileName(fileName, mimeType);
    await storeOriginal(env, id, body, attachmentName, mimeType, { noteAttachment: "staged", attachmentName });
    return { id };
  }
  if (mode === "prepare") return { id: await originalId() };
  if (!["url", "files", "compose-url", "compose-files"].includes(mode)) throw new RequestError(400, "共有メモの種類を確認してください。");
  const data = await readSharedText(request);
  const content = sharedText(data?.text);
  const labels = data?.labels ?? "";
  if (typeof labels !== "string") throw new RequestError(400, "ラベル欄には文字列を指定してください。");
  if (mode === "url" || mode === "compose-url") {
    const url = sharedText(data?.url);
    if (!url) throw new RequestError(400, "共有するURLまたは文章を指定してください。");
    if (mode === "compose-url") return createShareDraft(env, new URL(request.url).origin, url);
    return saveSharedNote(request, env, [content, url].filter(Boolean).join("\n\n"), [], labels);
  }
  const count = Number(data?.count);
  const last = await sharedAttachmentId(data?.batch, count);
  const remaining = await Promise.all(Array.from({ length: count - 1 }, (_, index) => sharedAttachmentId(data.batch, index + 1)));
  if (mode === "compose-files") return createShareDraft(env, new URL(request.url).origin, "", [...remaining, last]);
  return saveSharedNote(request, env, content, [...remaining, last], labels);
}
