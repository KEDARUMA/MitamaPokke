import { originalId, originalMetadata, readBounded, RequestError } from "./originals.js";

// 設定は十進MBで扱い、unlimitedはアプリ側の上限を設けない。
const MB = 1_000_000;
const DEFAULT_LIMIT_MB = 300;
const PART_BYTES = 8 * 1024 ** 2;
const MAX_PARTS = 10_000;
const MAX_ETAG_LENGTH = 512;
const manifestKey = (id) => "web-uploads/" + id;

export function webUploadLimit(env) {
  const setting = env.WEB_UPLOAD_LIMIT_MB ?? String(DEFAULT_LIMIT_MB);
  if (setting === "unlimited") return null;
  const limit = Math.round(Number(setting) * MB);
  if (!/^\d+(?:\.\d{1,6})?$/.test(setting) || !Number.isSafeInteger(limit) || limit <= 0) {
    throw new RequestError(503, "WEB_UPLOAD_LIMIT_MB には正のMB値または unlimited を指定してください。");
  }
  return limit;
}

// 申告サイズは開始時に検査し、各パートの実際の長さも受信時に検査する。
export function checkWebUploadSize(env, size) {
  const limit = webUploadLimit(env);
  if (limit !== null && size > limit) {
    throw new RequestError(413, `1ファイルの上限は${limit / MB} MBです。`);
  }
}

// 開始と確定のJSONだけを小さな制御データとして読み取る。
async function uploadJson(request, limit) {
  const bytes = await readBounded(request.body, limit);
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new RequestError(400, "アップロードの情報を読み取れませんでした。");
  }
}

// R2のマルチパートIDと確定時に照合する情報を保存する。
export async function startWebUpload(request, env) {
  const { fileName, mimeType, size, attachment } = await uploadJson(request, 4096) ?? {};
  if (typeof fileName !== "string" || !fileName || typeof mimeType !== "string"
      || !Number.isSafeInteger(size) || size < 0 || typeof attachment !== "boolean") {
    throw new RequestError(400, "ファイル名と容量を確認してください。");
  }
  checkWebUploadSize(env, size);
  const id = await originalId();
  const metadata = { ...originalMetadata(fileName, mimeType), webUpload: "1" };
  if (attachment) {
    metadata.noteAttachment = "staged";
    metadata.attachmentName = fileName.replace(/[\u0000-\u001f\u007f/\\:]/g, "_")
      .slice(0, 480).toWellFormed();
    if ([".", ".."].includes(metadata.attachmentName)) metadata.attachmentName = "attachment";
  }
  return { id, partSize: await startMultipartUpload(env, id, size, metadata) };
}

// 原本とインポートで、保存先のキーを分けながら同じ分割送信処理を使う。
export async function startMultipartUpload(env, key, size, metadata, httpMetadata) {
  const partSize = Math.max(PART_BYTES, Math.ceil(size / MAX_PARTS));
  const upload = size ? await env.ORIGINALS.createMultipartUpload(key, { customMetadata: metadata, httpMetadata }) : null;
  try {
    await env.ORIGINALS.put(manifestKey(key), JSON.stringify({ metadata, size, partSize, uploadId: upload?.uploadId }));
  } catch (error) {
    if (upload) await upload.abort();
    throw error;
  }
  return partSize;
}

// 申告した容量と一致するバイトだけをメモリに蓄積せずR2に送る。
export async function writeWebUploadPart(request, env, id, partNumber) {
  const manifest = await env.ORIGINALS.get(manifestKey(id));
  if (!manifest) throw new RequestError(404, "アップロードが見つかりません。");
  const { size, partSize, uploadId } = await manifest.json();
  const offset = (partNumber - 1) * partSize;
  if (!uploadId || !request.body || !Number.isSafeInteger(partNumber) || partNumber < 1 || offset >= size) {
    throw new RequestError(400, "アップロードの分割番号を確認してください。");
  }
  const length = Math.min(partSize, size - offset);
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) !== length) {
    throw new RequestError(400, "分割データの容量が一致しません。");
  }
  const stream = new FixedLengthStream(length);
  const upload = env.ORIGINALS.resumeMultipartUpload(id, uploadId);
  const [part] = await Promise.all([
    upload.uploadPart(partNumber, stream.readable),
    request.body.pipeTo(stream.writable),
  ]);
  return { partNumber: part.partNumber, etag: part.etag };
}

// 同じ確定要求の再送では、保存済みの原本を返す。
export async function finishWebUpload(request, env, id) {
  return finishMultipartUpload(request, env, id, checkWebUploadSize);
}

// 保存先ごとの容量制約を維持し、同じパート検証と確定処理を使う。
export async function finishMultipartUpload(request, env, id, checkSize) {
  const { parts } = await uploadJson(request, MAX_PARTS * (MAX_ETAG_LENGTH + 64)) ?? {};
  const manifest = await env.ORIGINALS.get(manifestKey(id));
  if (!manifest) {
    const original = await env.ORIGINALS.head(id);
    if (original?.customMetadata.webUpload === "1") return original;
    throw new RequestError(404, "アップロードが見つかりません。");
  }
  const { metadata, size, partSize, uploadId } = await manifest.json();
  checkSize?.(env, size);
  if (!Array.isArray(parts) || parts.length !== Math.ceil(size / partSize)
      || parts.some((part, index) => part?.partNumber !== index + 1
        || typeof part.etag !== "string" || !part.etag || part.etag.length > MAX_ETAG_LENGTH)) {
    throw new RequestError(400, "アップロードの分割データを確認してください。");
  }
  let original = await env.ORIGINALS.head(id);
  if (!original) {
    original = uploadId ? await env.ORIGINALS.resumeMultipartUpload(id, uploadId).complete(parts)
      : await env.ORIGINALS.put(id, new Uint8Array(), { customMetadata: metadata });
    // 本番のR2では分割確定の応答にメタデータがないことがあるため、保存済みの原本から取得する。
    if (uploadId && metadata.webUpload === "1" && original.customMetadata?.webUpload !== "1") {
      original = await env.ORIGINALS.head(id);
      if (original?.customMetadata?.webUpload !== "1") {
        throw new RequestError(503, "保存済みファイルの情報を取得できませんでした。もう一度お試しください。");
      }
    }
  }
  await env.ORIGINALS.delete(manifestKey(id));
  return original;
}

// 中断時は未確定のパートだけを削除し、確定済みの原本には触れない。
export async function abortWebUpload(env, id) {
  const manifest = await env.ORIGINALS.get(manifestKey(id));
  if (!manifest) return;
  const { uploadId } = await manifest.json();
  if (uploadId && !await env.ORIGINALS.head(id)) await env.ORIGINALS.resumeMultipartUpload(id, uploadId).abort();
  await env.ORIGINALS.delete(manifestKey(id));
}
