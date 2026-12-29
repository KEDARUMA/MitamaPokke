import { originalId, readBounded, readOriginal, RequestError, saveOriginal } from "./originals.js";
import { saveWebNote } from "./web-notes.js";
import { checkWebUploadSize } from "./web-uploads.js";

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
export async function saveSharedItem(request, env) {
  const encodedName = request.headers.get("x-file-name");
  if (encodedName === null) return saveSharedText(request, env);
  let fileName;
  try {
    fileName = decodeURIComponent(encodedName);
  } catch {
    throw new RequestError(400, "共有ファイル名をURLエンコードしてください。");
  }
  const shareId = request.headers.get("x-share-id");
  if (!fileName.trim() || (shareId !== null && !/^[\w:-]{1,80}$/.test(shareId))) {
    throw new RequestError(400, "共有ファイル名または登録識別子を確認してください。");
  }
  const length = request.headers.get("content-length");
  const size = Number(length);
  if (!request.body || (length !== null && (!Number.isSafeInteger(size) || size <= 0))) {
    throw new RequestError(400, "共有ファイルに内容がありません。");
  }
  if (length !== null) checkWebUploadSize(env, size);
  const body = length === null ? await readOriginal(request) : request.body;
  if (length === null) {
    if (!body.byteLength) throw new RequestError(400, "共有ファイルに内容がありません。");
    checkWebUploadSize(env, body.byteLength);
  }
  const id = await originalId(shareId && "mobile-share:" + shareId);
  return saveOriginal(env, id, body, fileName, request.headers.get("content-type"));
}
