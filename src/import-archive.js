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

// Keepの各バッチがZIP全体の目次をzip.jsで組み立て直さないよう、目次だけを軽量に保持する。
// R2へ接続したReaderはリクエストをまたいで使わず、検証済みの目次を1件だけ再利用する。
const CENTRAL_HEADER_SIZE = 46;
const END_RECORD_SIZE = 22;
const UTF8_NAME = 0x0800;
let recentKeepDirectory;

// 単一ディスク・標準のZIPだけを最適化し、それ以外は通常のZIPリーダーに任せる。
async function readKeepDirectory(bucket, object, accepts) {
  const reader = new ArchiveReader(bucket, object);
  if (object.size < END_RECORD_SIZE) return null;
  const endOffset = object.size - END_RECORD_SIZE;
  const end = await reader.readUint8Array(endOffset, END_RECORD_SIZE);
  const record = new DataView(end.buffer, end.byteOffset, end.byteLength);
  if (record.getUint32(0, true) !== 0x06054b50 || record.getUint16(20, true) !== 0
      || record.getUint16(4, true) !== 0 || record.getUint16(6, true) !== 0) return null;
  const count = record.getUint16(10, true);
  const size = record.getUint32(12, true);
  const offset = record.getUint32(16, true);
  if (!count || count > IMPORT_ZIP_ENTRIES || count !== record.getUint16(8, true)
      || size < count * CENTRAL_HEADER_SIZE || size > IMPORT_ATTACHMENT_LIMIT || offset + size !== endOffset) return null;
  const directory = await reader.readUint8Array(offset, size);
  const fields = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const entries = new Map();
  let position = 0;
  for (let index = 0; index < count; index++) {
    if (position + CENTRAL_HEADER_SIZE > size || fields.getUint32(position, true) !== 0x02014b50) return null;
    const fname = position + CENTRAL_HEADER_SIZE;
    const nameLength = fields.getUint16(position + 28, true);
    const extraLength = fields.getUint16(position + 30, true);
    const next = fname + nameLength + extraLength + fields.getUint16(position + 32, true);
    if (!nameLength || next > size || fields.getUint16(position + 34, true) !== 0
        || fields.getUint32(position + 42, true) >= offset) return null;
    const rawName = directory.subarray(fname, fname + nameLength);
    if (!(fields.getUint16(position + 8, true) & UTF8_NAME) && (extraLength || rawName.some((byte) => byte > 127))) {
      return null;
    }
    let filename;
    try {
      filename = decoder.decode(rawName);
    } catch {
      return null;
    }
    const attributes = fields.getUint32(position + 38, true);
    if (!filename.endsWith("/") && (attributes >>> 16 & 0xf000) !== 0x4000 && !(attributes & 0x10)) {
      const path = entryPath(filename);
      if (accepts(path)) {
        if (entries.has(path)) throw invalidZip();
        entries.set(path, directory.subarray(position, next));
      }
    }
    position = next;
  }
  return position === size ? { offset, entries } : null;
}

// 元のデータ範囲を保持したまま、必要な項目1件分の目次をzip.jsへ渡す。
class IndexedArchiveReader extends ArchiveReader {
  constructor(bucket, object, offset, entry) {
    super(bucket, object);
    this.directoryOffset = offset;
    this.tail = new Uint8Array(entry.length + END_RECORD_SIZE);
    this.tail.set(entry);
    const end = new DataView(this.tail.buffer, entry.length);
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, 1, true);
    end.setUint16(10, 1, true);
    end.setUint32(12, entry.length, true);
    end.setUint32(16, offset, true);
    this.size = offset + this.tail.length;
  }

  async readUint8Array(offset, length) {
    length = Math.min(length, this.size - offset);
    if (length === 0) return new Uint8Array();
    if (offset < 0 || length < 0 || length > IMPORT_ATTACHMENT_LIMIT) throw invalidZip();
    const before = Math.max(0, Math.min(length, this.directoryOffset - offset));
    if (!before) {
      const start = offset - this.directoryOffset;
      return this.tail.subarray(start, start + length);
    }
    const data = await super.readUint8Array(offset, before);
    if (before === length) return data;
    const joined = new Uint8Array(length);
    joined.set(data);
    joined.set(this.tail.subarray(0, length - before), before);
    return joined;
  }
}

// 項目の展開・サイズ・署名検証は従来どおりzip.jsで行う。
export async function openKeepImportZip(env, object, accepts) {
  const key = object.key + ":" + object.etag + ":" + object.size;
  if (recentKeepDirectory?.key !== key) {
    recentKeepDirectory = { key, directory: await readKeepDirectory(env.ORIGINALS, object, accepts) };
  }
  const directory = recentKeepDirectory.directory;
  if (!directory) {
    const archive = await openImportZip(env, object, accepts);
    return { paths: archive.entries.keys(), get: (path) => archive.entries.get(path), close: archive.close };
  }
  const readers = [];
  return {
    paths: directory.entries.keys(),
    async get(path) {
      const record = directory.entries.get(path);
      if (!record) return null;
      const reader = new ZipReader(new IndexedArchiveReader(env.ORIGINALS, object, directory.offset, record), ZIP_OPTIONS);
      readers.push(reader);
      const [entry] = await reader.getEntries();
      if (!entry || entry.directory || entryPath(entry.filename) !== path) throw invalidZip();
      return entry;
    },
    close: () => Promise.all(readers.map((reader) => reader.close())),
  };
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
