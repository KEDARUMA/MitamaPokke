import { Parser } from "htmlparser2";
import { SaxesParser } from "saxes";
import { IMPORT_ATTACHMENT_LIMIT } from "./import-archive.js";
import { storeImportedNote } from "./imported-notes.js";
import { RequestError, originalId, saveOriginal } from "./originals.js";

// 1ノートずつ読み出し、ENEX内の添付と本文のメモリ使用量を抑える。
const ENEX_NOTE_LIMIT = 24 * 1024 * 1024;
const READ_CHUNK = 32 * 1024;
const READ_ENCODER = new TextEncoder();
const NOTE_FIELDS = new Set(["title", "content", "created", "updated", "tag"]);
const BLOCK_TAGS = new Set(["div", "p", "br", "li", "tr", "td", "pre", "blockquote", "h1", "h2", "h3", "hr"]);
const HIDDEN_TAGS = new Set(["script", "style", "en-crypt"]);

// ENEXのエラー内容に原本の文字列を含めない。
function invalidEnex() {
  return new RequestError(422, "EvernoteのENEXを読み取れません。UTF-8形式と、ノート・添付の上限を確認してください。");
}

// ENEXのXMLは外部DTDを解決せず、ルート直下のノートだけを読む。
function noteParser(complete) {
  const parser = new SaxesParser();
  let depth = 0;
  let note, resource, capture, attributes;
  parser.on("error", () => { throw invalidEnex(); });
  parser.on("opentag", (tag) => {
    const name = tag.name;
    depth += 1;
    if (depth === 1 && name !== "en-export") throw invalidEnex();
    if (depth === 2 && name === "note") note = { tags: [], resources: [] };
    if (!note) return;
    if (depth === 3 && NOTE_FIELDS.has(name)) capture = { name, depth, text: [] };
    if (depth === 3 && name === "resource") resource = {};
    if (!resource) return;
    if (depth === 4 && ["data", "mime"].includes(name)) {
      if (name === "data" && tag.attributes.encoding !== "base64") throw invalidEnex();
      capture = { name, depth, text: [] };
    }
    if (depth === 4 && name === "resource-attributes") attributes = true;
    if (depth === 5 && attributes && name === "file-name") capture = { name, depth, text: [] };
  });
  const collect = (text) => capture?.text.push(text);
  parser.on("text", collect);
  parser.on("cdata", collect);
  parser.on("closetag", (tag) => {
    if (capture?.depth === depth) {
      const value = capture.text.join("");
      if (capture.name === "tag") note.tags.push(value);
      else (resource ?? note)[capture.name] = value;
      capture = undefined;
    }
    if (depth === 4 && tag.name === "resource-attributes") attributes = false;
    if (depth === 3 && resource && tag.name === "resource") {
      note.resources.push(resource);
      resource = undefined;
    }
    if (depth === 2 && note && tag.name === "note") {
      complete(note, parser.position);
      note = undefined;
    }
    depth -= 1;
  });
  return parser;
}

// 文字の位置をUTF-8のバイト位置に変換し、次回はR2の範囲読み取りで直前のノートの末尾から再開する。
export async function* evernoteItems(env, object, job) {
  const raw = await env.ORIGINALS.get(object.key, { range: { offset: job.byte_offset } });
  if (!raw?.body) throw invalidEnex();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const stream = raw.body.getReader();
  const pending = [];
  let chars = 0;
  let offset = job.byte_offset;
  let lastNote = offset;
  let text = "";
  const parser = noteParser((note, position) => {
    const byteOffset = offset + READ_ENCODER.encode(text.slice(0, position - chars)).length;
    if (byteOffset <= lastNote || byteOffset - lastNote > ENEX_NOTE_LIMIT) throw invalidEnex();
    lastNote = byteOffset;
    pending.push({ byteOffset, save: () => saveEvernoteNote(env, job, note) });
  });
  if (offset) {
    const root = "<en-export>";
    parser.write(root);
    chars = root.length;
  }
  try {
    while (true) {
      const { value, done } = await stream.read();
      if (done) break;
      for (let start = 0; start < value.length; start += READ_CHUNK) {
        text = decoder.decode(value.subarray(start, start + READ_CHUNK), { stream: true });
        parser.write(text);
        chars += text.length;
        offset += READ_ENCODER.encode(text).length;
        if (offset - lastNote > ENEX_NOTE_LIMIT) throw invalidEnex();
        while (pending.length) yield pending.shift();
      }
    }
    text = decoder.decode();
    parser.write(text).close();
    while (pending.length) yield pending.shift();
  } catch (error) {
    throw error instanceof RequestError ? error : invalidEnex();
  } finally {
    await stream.cancel().catch(() => {});
    stream.releaseLock();
  }
}

// ENMLをプレーンテキストにし、実行や外部読み込みが起きる要素は表示しない。
function noteText(content) {
  const parts = [];
  let hidden = 0;
  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === "en-crypt" && !hidden) parts.push("[暗号化された部分]");
      if (HIDDEN_TAGS.has(name)) hidden += 1;
      if (hidden) return;
      if (BLOCK_TAGS.has(name)) parts.push("\n");
      if (name === "en-todo") parts.push(attributes.checked === "true" ? "[x] " : "[ ] ");
    },
    ontext(text) {
      if (!hidden) parts.push(text);
    },
    onclosetag(name) {
      if (HIDDEN_TAGS.has(name)) hidden -= 1;
      if (!hidden && BLOCK_TAGS.has(name)) parts.push("\n");
    },
  }, { recognizeSelfClosing: true });
  parser.end(content);
  return parts.join("").replace(/\n{3,}/g, "\n\n").trim();
}

// EvernoteのUTC表記を扱い、エクスポートになかった日時は空のまま保持する。
function timeValue(value) {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value?.trim() ?? "");
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const time = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

// 本文・属性・添付データからIDを作り、同じENEXを再投入してもメモを重複させない。
async function saveEvernoteNote(env, job, note) {
  const title = note.title?.trim() || "Evernote メモ";
  const tags = note.tags.map((tag) => tag.trim()).filter(Boolean);
  const createdAt = timeValue(note.created);
  const updatedAt = timeValue(note.updated);
  const content = note.content ?? "";
  const resources = [];
  for (const resource of note.resources) {
    const data = resource.data?.replace(/\s+/g, "");
    if (data === undefined || data.length > Math.ceil(IMPORT_ATTACHMENT_LIMIT / 3) * 4) throw invalidEnex();
    let bytes;
    try {
      bytes = Uint8Array.fromBase64(data, { lastChunkHandling: "strict" });
    } catch {
      throw invalidEnex();
    }
    if (bytes.length > IMPORT_ATTACHMENT_LIMIT) throw invalidEnex();
    const fileName = resource["file-name"]?.trim() || `attachment-${resources.length + 1}`;
    const mimeType = resource.mime?.trim() || "application/octet-stream";
    const checksum = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
    resources.push({ fileName, mimeType, checksum, bytes });
  }
  const fingerprints = resources.map(({ fileName, mimeType, checksum }) => [fileName, mimeType, checksum]);
  const id = await originalId(JSON.stringify(["evernote", title, tags, createdAt, updatedAt, content, fingerprints]));
  const joined = [title, noteText(content), tags.length ? "タグ: " + tags.join(", ") : "",
    resources.length ? "添付: " + resources.map(({ fileName }) => fileName).join(", ") : ""].filter(Boolean).join("\n\n");
  return storeImportedNote(env, job, {
    id, bytes: READ_ENCODER.encode(joined), fileName: title + ".txt", mimeType: "text/plain",
    metadata: { title, tags, createdAt, updatedAt },
    async saveAttachments() {
      const items = [];
      for (const [index, { fileName, mimeType, bytes }] of resources.entries()) {
        const resourceId = await originalId("evernote:attachment:" + id + ":" + index);
        const saved = await saveOriginal(env, resourceId, bytes, fileName, mimeType);
        items.push({ id: resourceId, fileName: saved.customMetadata.fileName });
      }
      return items;
    },
  });
}
