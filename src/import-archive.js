import { Reader, ZipReader } from "@zip.js/zip.js/lib/zip-core-native.js";
import { RequestError } from "./originals.js";

// ZIP本体は一度に展開せず、R2から必要な範囲だけを読み込む。
export const IMPORT_ATTACHMENT_LIMIT = 8 * 1024 * 1024;
export const IMPORT_ZIP_ENTRIES = 12_000;
const ZIP_OPTIONS = { useWebWorkers: false, useCompressionStream: true };

class ArchiveReader extends Reader {
  constructor(bucket, object) {
    super();
    this.bucket = bucket;
    this.key = object.key;
    this.size = object.size;
  }

  async readUint8Array(offset, length) {
    length = Math.min(length, this.size - offset);
    if (length === 0) return new Uint8Array();
    if (offset < 0 || length < 0 || length > IMPORT_ATTACHMENT_LIMIT) throw invalidZip();
    const object = await this.bucket.get(this.key, { range: { offset, length } });
    if (!object) throw new Error("ZIPの範囲を取得できません。");
    return new Uint8Array(await object.arrayBuffer());
  }
}

// ZIPのパスを展開先にせず、アーカイブ内の照合キーとして使う。
export function entryPath(value) {
  if (typeof value !== "string") throw invalidZip();
  const path = value.replace(/^\.\//, "").normalize("NFC");
  if (!path || /[\\\u0000-\u001f]/u.test(path) || /^[\w-]+:/.test(path)
      || path.split("/").some((part) => !part || part === "." || part === "..")) throw invalidZip();
  return path;
}

// 読めないアーカイブを取り込み失敗として表示する。
export function invalidZip() {
  return new RequestError(422, "ZIPを読み取れません。破損、未対応の形式、または取り込み上限を確認してください。");
}

// 名前の衝突を検査し、ZIP内の参照先をまとめる。
export async function openImportZip(env, object, accepts = () => true) {
  const reader = new ZipReader(new ArchiveReader(env.ORIGINALS, object), ZIP_OPTIONS);
  const entries = new Map();
  try {
    let count = 0;
    for await (const entry of reader.getEntriesGenerator()) {
      if (++count > IMPORT_ZIP_ENTRIES) throw invalidZip();
      if (entry.directory) continue;
      const path = entryPath(entry.filename);
      if (!accepts(path)) continue;
      if (entries.has(path)) throw invalidZip();
      entries.set(path, entry);
    }
    return { entries, close: () => reader.close() };
  } catch (error) {
    await reader.close();
    throw error instanceof RequestError ? error : invalidZip();
  }
}

// 宣言サイズと実際に展開したサイズを両方検査する。
export async function entryBytes(entry, limit) {
  const size = checkedEntrySize(entry, limit);
  const bytes = new Uint8Array(size);
  let offset = 0;
  try {
    await entry.getData(new WritableStream({
      write(chunk) {
        if (offset + chunk.length > size) throw invalidZip();
        bytes.set(chunk, offset);
        offset += chunk.length;
      },
    }), { checkSignature: true, ...ZIP_OPTIONS });
  } catch {
    throw invalidZip();
  }
  if (offset !== size) throw invalidZip();
  return bytes;
}

// Notionの分割ZIPはメモリを経由して丸ごと展開せず、続きの処理に使えるようR2に保管する。
export async function saveNestedZip(env, entry, key, limit) {
  const size = checkedEntrySize(entry, limit);
  const existing = await env.ORIGINALS.head(key);
  if (existing) return existing;
  if (!size) throw invalidZip();
  const stream = new FixedLengthStream(size);
  const verified = new TransformStream();
  await Promise.all([
    entry.getData(verified.writable, { checkSignature: true, ...ZIP_OPTIONS, preventClose: true })
      .then(async () => {
        const writer = verified.writable.getWriter();
        await writer.close();
      }, async (error) => {
        await verified.writable.abort(error).catch(() => {});
        throw invalidZip();
      }),
    verified.readable.pipeTo(stream.writable),
    env.ORIGINALS.put(key, stream.readable),
  ]);
  return env.ORIGINALS.head(key);
}

// 暗号化ZIPと宣言上限を超えるファイルは読み取り対象外にする。
function checkedEntrySize(entry, limit) {
  const size = entry.uncompressedSize;
  if (!Number.isSafeInteger(size) || size < 0 || size > limit || entry.encrypted) throw invalidZip();
  return size;
}
