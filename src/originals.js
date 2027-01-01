import { catalogStatement, originalPurgePending } from "./library-store.js";
import { attachmentMedia } from "./attachment-types.js";

// PoCでメモリに保持する原本の上限。
const MAX_FILE_BYTES = 8 * 1024 * 1024;

// 原本リンクを共有できる時間。
const DOWNLOAD_TTL_SECONDS = 600;

// ChatGPTで確認した配信先を完全一致で許可する。
const DEFAULT_DOWNLOAD_HOSTS = "files.oaiusercontent.com,sdmntprjapaneast.oaiusercontent.com";

// ルート間で共通のHTTPエラーを返す。
export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// 上限を超えた時点で読み込みを打ち切る。
export async function readBounded(body, limit) {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new RequestError(413, "ファイルまたはリクエストが大きすぎます。");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

// URLのホストを完全一致で検査し、リダイレクト先への転送を防ぐ。
export async function fetchAttachment(downloadUrl, env, fetchFile) {
  const allowedHosts = (env.FILE_DOWNLOAD_HOSTS ?? DEFAULT_DOWNLOAD_HOSTS)
    .split(",").map((host) => host.trim().toLowerCase());
  const url = URL.parse(downloadUrl);
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password
      || !allowedHosts.includes(url.hostname)) {
    throw new RequestError(400, "添付ファイルの取得先を確認できません。");
  }

  let response;
  try {
    response = await fetchFile(url.href, {
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new RequestError(502, "添付ファイルの取得に失敗しました。");
  }
  if (!response.ok || response.status === 206) {
    await response.body?.cancel();
    throw new RequestError(502, "添付ファイルの原本を取得できませんでした。");
  }
  try {
    return {
      bytes: await readOriginal(response),
      mimeType: response.headers.get("content-type"),
    };
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(502, "添付ファイルの読み込みが途中で終了しました。");
  }
}

// Content-Lengthが省略された場合も同じ上限を適用する。
export async function readOriginal(input) {
  if (Number(input.headers.get("content-length")) > MAX_FILE_BYTES) {
    await input.body?.cancel();
    throw new RequestError(413, "このPoCでは原本を8 MiBまで登録できます。");
  }
  return readBounded(input.body, MAX_FILE_BYTES);
}

// 添付の再送時に同じ原本IDを返す。Webからの登録には新しいIDを発行する。
export async function originalId(attachmentId) {
  if (!attachmentId) return crypto.randomUUID().replaceAll("-", "");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(attachmentId));
  return new Uint8Array(digest).toHex();
}

// 一括保存と分割保存で、ファイル名とMIME型を同じ規則で整える。
export function originalMetadata(name, mediaType) {
  const fileName = (name || "attachment").toWellFormed().replace(/[\u0000-\u001f\u007f/\\]/g, "_").slice(0, 120).toWellFormed();
  const type = mediaType?.split(";", 1)[0].trim().toLowerCase() ?? "";
  const mimeType = /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : "application/octet-stream";
  return { fileName, mimeType };
}

// 原本を書き込み、一覧への登録は呼び出し元に委ねる。
export async function storeOriginal(env, id, bytes, name, mediaType, metadata = {}) {
  if (await originalPurgePending(env, id)) {
    throw new RequestError(409, "この原本を削除しています。削除が完了してから登録してください。");
  }
  const saved = await env.ORIGINALS.put(id, bytes, {
    onlyIf: { etagDoesNotMatch: "*" },
    customMetadata: { ...metadata, ...originalMetadata(name, mediaType) },
  });
  return saved ?? await env.ORIGINALS.head(id);
}

// 通常の原本登録は保存後に一覧にも反映する。
export async function saveOriginal(env, id, bytes, name, mediaType, metadata = {}) {
  const object = await storeOriginal(env, id, bytes, name, mediaType, metadata);
  if (env.DB && object) await catalogStatement(env.DB, object).run();
  return object;
}

// HMACに原本IDと有効期限を含め、別の原本への流用を防ぐ。
async function signingKey(env) {
  if (typeof env.DOWNLOAD_SIGNING_KEY !== "string" || env.DOWNLOAD_SIGNING_KEY.length < 32) {
    throw new RequestError(503, "原本リンクの署名鍵が設定されていません。");
  }
  return crypto.subtle.importKey(
    "raw", new TextEncoder().encode(env.DOWNLOAD_SIGNING_KEY),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"],
  );
}

// 原本IDの期限付きリンクを発行する。
export async function signedOriginalLink(env, baseUrl, id) {
  const expires = Math.floor(Date.now() / 1000) + DOWNLOAD_TTL_SECONDS;
  const payload = new TextEncoder().encode(id + ":" + expires);
  const signature = await crypto.subtle.sign("HMAC", await signingKey(env), payload);
  const url = new URL("/files/" + id, env.PUBLIC_BASE_URL || baseUrl);
  url.searchParams.set("expires", String(expires));
  url.searchParams.set("signature", new Uint8Array(signature).toHex());
  return { downloadUrl: url.href, expiresAt: new Date(expires * 1000).toISOString() };
}

// 原本の取得に必要な情報を返す。
export async function describeOriginal(env, baseUrl, object) {
  const downloadFileName = originalDownloadName(object);
  return {
    id: object.key,
    fileName: object.customMetadata.fileName,
    mimeType: object.customMetadata.mimeType,
    size: object.size,
    ...(downloadFileName !== object.customMetadata.fileName ? { downloadFileName } : {}),
    ...await signedOriginalLink(env, baseUrl, object.key),
  };
}

// 回答のタイトルは維持し、ダウンロード時にMarkdownの拡張子を付ける。
function originalDownloadName(object) {
  const { fileName, notePresentation } = object.customMetadata;
  return notePresentation === "markdown" && !/\.m(?:d|arkdown)$/i.test(fileName) ? fileName + ".md" : fileName;
}

// 検証済みの期限付きリンクだけに原本を返し、ブラウザ内での実行を避ける。
export async function downloadOriginal(env, url, id, request) {
  const expires = url.searchParams.get("expires");
  const signature = url.searchParams.get("signature");
  if (!/^\d{1,12}$/.test(expires ?? "") || Number(expires) <= Date.now() / 1000
      || !/^[a-f0-9]{64}$/.test(signature ?? "")) {
    throw new RequestError(403, "原本リンクが無効か期限切れです。");
  }
  const payload = new TextEncoder().encode(id + ":" + expires);
  const valid = await crypto.subtle.verify(
    "HMAC", await signingKey(env), Uint8Array.fromHex(signature), payload,
  );
  if (!valid) throw new RequestError(403, "原本リンクが無効か期限切れです。");
  if (await originalPurgePending(env, id)) throw new RequestError(404, "原本が見つかりません。");
  if (url.searchParams.get("preview") === "1") {
    return previewOriginal(env, id, request, url.searchParams.get("thumbnail") === "1");
  }
  const object = await env.ORIGINALS.get(id);
  if (!object) throw new RequestError(404, "原本が見つかりません。");
  const name = encodeURIComponent(originalDownloadName(object))
    .replace(/['()*]/g, (character) => "%" + character.charCodeAt(0).toString(16));
  return new Response(object.body, {
    headers: {
      "content-type": object.customMetadata.mimeType,
      "content-length": String(object.size),
      "content-disposition": "attachment; filename*=UTF-8''" + name,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

// ブラウザーのシークやPDF表示に必要な単一のバイト範囲を解釈する。
function previewByteRange(header, size) {
  const parts = /^bytes=(\d*)-(\d*)$/i.exec(header ?? "");
  if (!parts || (!parts[1] && !parts[2])) return null;
  const [, start, end] = parts;
  const offset = start ? Number(start) : Math.max(0, size - Number(end));
  const last = start && end ? Math.min(size - 1, Number(end)) : size - 1;
  return offset <= last ? { offset, length: last - offset + 1 } : { length: 0 };
}

// 署名を検証した原本のうち、PDFとメディアだけをインラインで返す。
async function previewOriginal(env, id, request, thumbnail) {
  const metadata = await env.ORIGINALS.head(id);
  if (!metadata) throw new RequestError(404, "原本が見つかりません。");
  const { fileName, mimeType: storedType } = metadata.customMetadata;
  const { kind, mimeType } = attachmentMedia(fileName, storedType);
  if (!["pdf", "video", "audio"].includes(kind)) {
    throw new RequestError(415, "この形式はブラウザー内で開けません。");
  }
  if (kind === "pdf") {
    const prefix = metadata.size > 0 && await env.ORIGINALS.get(id, { range: { offset: 0, length: Math.min(1024, metadata.size) } });
    if (!prefix || !new TextDecoder().decode(await prefix.arrayBuffer()).includes("%PDF-")) {
      throw new RequestError(415, "PDFを読み取れませんでした。");
    }
  }
  const { size } = metadata;
  const name = encodeURIComponent(fileName).replace(/['()*]/g, (character) => "%" + character.charCodeAt(0).toString(16));
  const headers = new Headers({
    "content-type": mimeType,
    "content-disposition": "inline; filename*=UTF-8''" + name,
    "accept-ranges": "bytes",
    "cache-control": "private, no-store",
    "content-security-policy": "frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
  });
  // 署名済みPDFのサムネイルは、ChatGPTのフレームから本文を取得して描画する。
  if (kind === "pdf" && thumbnail) headers.set("access-control-allow-origin", "*");
  const range = request.method === "GET" && !request.headers.has("if-range")
    ? previewByteRange(request.headers.get("range"), size) : null;
  if (range?.length === 0) {
    headers.set("content-range", "bytes */" + size);
    return new Response(null, { status: 416, headers });
  }
  headers.set("content-length", String(range?.length ?? size));
  if (request.method === "HEAD") return new Response(null, { headers });
  const object = await env.ORIGINALS.get(id, range ? { range } : undefined);
  if (!object) throw new RequestError(404, "原本が見つかりません。");
  if (range) headers.set("content-range", `bytes ${range.offset}-${range.offset + range.length - 1}/${size}`);
  return new Response(object.body, { status: range ? 206 : 200, headers });
}
