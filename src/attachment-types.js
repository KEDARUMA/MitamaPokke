// MIME型が不明な原本は、プレビューに対応する拡張子で補う。
const MIME_BY_EXTENSION = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  webp: "image/webp", gif: "image/gif", svg: "image/svg+xml", avif: "image/avif", bmp: "image/bmp",
  mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", ogv: "video/ogg",
  mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg",
  aac: "audio/aac", flac: "audio/flac", opus: "audio/ogg", aif: "audio/aiff", aiff: "audio/aiff",
};

// プレビューの種類と、ブラウザーへ渡すMIME型をそろえる。
export function attachmentMedia(name, type) {
  const extension = /\.([a-z0-9]+)$/i.exec(name ?? "")?.[1].toLowerCase();
  const mime = String(type ?? "").split(";", 1)[0].trim().toLowerCase();
  const mimeType = mime && mime !== "application/octet-stream" ? mime
    : Object.hasOwn(MIME_BY_EXTENSION, extension) ? MIME_BY_EXTENSION[extension] : undefined;
  const kind = mimeType === "application/pdf" ? "pdf" : /^(image|audio|video)\/[a-z0-9.+-]+$/.exec(mimeType)?.[1];
  return { kind, mimeType };
}

// 閲覧用の本文表示に対応する拡張子を判定する。
export function attachmentDocumentFormat(name) {
  if (/\.txt$/i.test(name)) return "text";
  if (/\.(md|markdown)$/i.test(name)) return "markdown";
  if (/\.html?$/i.test(name)) return "html";
}
