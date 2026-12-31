import { embedOriginalMedia } from "./workers-ai.js";

// 原本を直接送れる形式と、モデルの文脈上限に余裕を持たせた運用上限。
const FORMATS = [
  { kind: "audio", extension: "wav", mimes: ["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"], maxSeconds: 240 },
  { kind: "video", extension: "mp4", mimes: ["video/mp4"], maxSeconds: 45 },
];
const MAX_MEDIA_BYTES = 8 * 1024 ** 2;
const MAX_HEADER_ENTRIES = 256;

// 旧方式の索引や対象外の状態を、対応する原本だけ再計算する。
export const DIRECT_MEDIA_INDEX_VERSION = 4;

// 原本の台帳に保存されたMIME型を使い、不明な場合は拡張子から補う。
export function directMediaFormat({ fileName = "", mimeType = "" } = {}) {
  const mime = mimeType.toLowerCase();
  return FORMATS.find(({ extension, mimes }) => mimes.includes(mime)
    || (mime === "application/octet-stream" && fileName.toLowerCase().endsWith("." + extension)));
}

// 既存原本の再索引でも、登録時と同じ形式を対象にする。
export function directMediaSql(item) {
  const mime = `lower(${item}.mime_type)`;
  const formats = FORMATS.map(({ extension, mimes }) => `(${mime} IN (${mimes.map((value) => "'" + value + "'").join(", ")})
    OR (${mime} = 'application/octet-stream' AND lower(${item}.file_name) GLOB '*.${extension}'))`);
  return "(" + formats.join(" OR ") + ")";
}

// 原本の大きさと再生時間を検査し、変換せずに一つのベクトルを作る。
export async function indexOriginalMedia(env, object, format) {
  if (object.size === 0 || object.size > MAX_MEDIA_BYTES) {
    await object.body.cancel();
    return null;
  }
  const bytes = new Uint8Array(await object.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const seconds = format.kind === "audio" ? wavDuration(view) : mp4Duration(view);
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > format.maxSeconds) return null;
  return {
    text: object.customMetadata.fileName || "",
    modality: format.kind === "audio" ? "text" : "image",
    mediaKind: format.kind,
    embedding: await embedOriginalMedia(env, format.kind, bytes.toBase64()),
  };
}

// RIFF/WAVEのPCM音声は、データの長さと毎秒のバイト数から秒数を読む。
function wavDuration(view) {
  if (view.byteLength < 12 || tag(view, 0) !== "RIFF" || tag(view, 8) !== "WAVE") return;
  const limit = view.getUint32(4, true) + 8;
  if (limit > view.byteLength) return;
  let bytesPerSecond;
  let dataBytes;
  for (let offset = 12, entries = 0; offset + 8 <= limit && entries < MAX_HEADER_ENTRIES; entries++) {
    const length = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + length > limit) return;
    const type = tag(view, offset);
    if (type === "fmt " && length >= 16) {
      if (view.getUint16(start, true) !== 1) return;
      bytesPerSecond = view.getUint32(start + 4, true) * view.getUint16(start + 12, true);
    } else if (type === "data") {
      dataBytes = length;
    }
    if (bytesPerSecond && dataBytes !== undefined) return dataBytes / bytesPerSecond;
    offset = start + length + (length % 2);
  }
}

// MP4のムービーヘッダーを読み、映像トラックを持つ完結した原本だけを扱う。
function mp4Duration(view) {
  const file = readBoxes(view, 0, view.byteLength);
  if (!file.some(({ type }) => type === "ftyp") || !file.some(({ type }) => type === "mdat")
      || file.some(({ type }) => type === "moof")) return;
  const movie = file.find(({ type }) => type === "moov");
  if (!movie) return;
  const children = readBoxes(view, movie.start, movie.end);
  const header = children.find(({ type }) => type === "mvhd");
  if (!header || header.start >= header.end) return;
  const version = view.getUint8(header.start);
  const start = header.start + (version === 1 ? 20 : 12);
  if (version > 1 || start + (version === 1 ? 12 : 8) > header.end) return;
  const timescale = view.getUint32(start);
  const duration = version === 1 ? Number(view.getBigUint64(start + 4)) : view.getUint32(start + 4);
  if (!timescale || !Number.isSafeInteger(duration)) return;
  const video = children.some((track) => {
    if (track.type !== "trak") return false;
    const media = readBoxes(view, track.start, track.end).find(({ type }) => type === "mdia");
    if (!media) return false;
    return readBoxes(view, media.start, media.end).some(({ type, start, end }) =>
      type === "hdlr" && start + 12 <= end && tag(view, start + 8) === "vide");
  });
  return video ? duration / timescale : undefined;
}

// ボックスの長さを親の範囲に限定してヘッダーをたどる。
function readBoxes(view, offset, end) {
  const boxes = [];
  while (offset < end) {
    if (offset + 8 > end || boxes.length >= MAX_HEADER_ENTRIES) return [];
    const type = tag(view, offset + 4);
    let length = view.getUint32(offset);
    let headerBytes = 8;
    if (length === 1) {
      headerBytes = 16;
      if (offset + headerBytes > end) return [];
      length = Number(view.getBigUint64(offset + 8));
    } else if (length === 0) {
      length = end - offset;
    }
    if (length < headerBytes || length > end - offset) return [];
    boxes.push({ type, start: offset + headerBytes, end: offset + length });
    offset += length;
  }
  return boxes;
}

// コンテナヘッダーの4文字コードを読む。
function tag(view, offset) {
  return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1),
    view.getUint8(offset + 2), view.getUint8(offset + 3));
}
