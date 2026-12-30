import { originalId, readBounded, readOriginal, RequestError, saveOriginal } from "./originals.js";
import { saveWebNote } from "./web-notes.js";
import { checkWebUploadSize } from "./web-uploads.js";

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

// 共有されたURLや文章を、通常のプレーンテキストメモとして保存する。
async function saveSharedText(request, env) {
  const type = request.headers.get("content-type")?.split(";", 1)[0];
  if (type !== "application/json") throw new RequestError(415, "共有メモはJSONで送信してください。");
  const bytes = await readBounded(request.body, 1024 ** 2);
  let data;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new RequestError(400, "共有メモを読み取れませんでした。");
  }
  const content = typeof data?.text === "string" ? data.text.trim() : "";
  if (!content) throw new RequestError(400, "共有するURLまたは文章を指定してください。");
  const form = new FormData();
  form.set("format", "text");
  form.set("editor", "1");
  form.set("body", new Blob([content], { type: "text/plain" }), "共有メモ.txt");
  const { note } = await saveWebNote(new Request(request.url, { method: "POST", body: form }), env);
  return note;
}

// ファイルは元の形式で登録し、識別子付きの再送では同じ原本を使う。
export async function saveSharedItem(request, env, iphone = false) {
  const encodedName = request.headers.get("x-file-name");
  let mimeType = request.headers.get("content-type");
  const declaredType = mimeType?.split(";", 1)[0].trim().toLowerCase();
  if (encodedName === null && (!iphone || declaredType === "application/json")) return saveSharedText(request, env);
  let fileName;
  try {
    fileName = decodeURIComponent(encodedName ?? "");
  } catch {
    throw new RequestError(400, "共有ファイル名をURLエンコードしてください。");
  }
  const shareId = request.headers.get("x-share-id");
  const needsName = !fileName.trim();
  if ((needsName && !iphone) || (shareId !== null && !/^[\w:-]{1,80}$/.test(shareId))) {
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
    fileName = `${mimeType.startsWith("image/") ? "共有画像" : "共有ファイル"}.${extension}`;
  }
  const id = await originalId(shareId && "mobile-share:" + shareId);
  return saveOriginal(env, id, body, fileName, mimeType);
}
