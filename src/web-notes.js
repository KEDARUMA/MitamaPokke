import { parseDocument } from "htmlparser2";
import { marked } from "marked";
import { entryPath } from "./import-archive.js";
import { attachmentStatements } from "./note-attachments.js";
import { catalogStatement } from "./library-store.js";
import { parseNoteLabels } from "./note-labels.js";
import { describeOriginal, originalId, readBounded, RequestError, storeOriginal } from "./originals.js";
import { checkWebUploadSize } from "./web-uploads.js";

// MarkdownとHTMLの解析は1 MiB、原本1件は8 MiB、リクエスト全体は24 MiBまでに抑える。
const MIB = 1024 ** 2;
const MAX_MARKUP_BYTES = MIB;
const MAX_FILE_BYTES = 8 * MIB;
const MAX_REQUEST_BYTES = 24 * MIB;
// 編集版と検索用テキストをD1のバッチ内で更新できる大きさに抑える。
const MAX_EDIT_BYTES = 128 * 1024;
const MIME_TYPES = { text: "text/plain", markdown: "text/markdown", html: "text/html" };
const TAGS = new Set("p h1 h2 h3 h4 h5 h6 ul ol li blockquote pre code strong em b i del s u br hr table thead tbody tr th td figure figcaption".split(" "));
const BLOCKS = new Set("p h1 h2 h3 h4 h5 h6 li blockquote pre br hr tr th td figure figcaption div section article".split(" "));
const OMIT = new Set("script style iframe object embed head template noscript svg math audio video canvas".split(" "));

// ラベルの入力エラーをメモ本文とは別に返す。
function readNoteLabels(value) {
  try {
    return parseNoteLabels(value);
  } catch (error) {
    throw new RequestError(400, error.message);
  }
}

// 本文と添付のフォームを、共通のサイズ制限で読み取る。
async function readNoteForm(request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;/i.test(contentType)) {
    throw new RequestError(415, "メモ本文をフォームから送信してください。");
  }
  if (Number(request.headers.get("content-length")) > MAX_REQUEST_BYTES) {
    throw new RequestError(413, "メモと添付の合計は24 MiBまでです。");
  }
  const body = await readBounded(request.body, MAX_REQUEST_BYTES);
  try {
    return await new Response(body, { headers: { "content-type": contentType } }).formData();
  } catch {
    throw new RequestError(400, "メモ本文と添付を読み取れませんでした。");
  }
}

// 同梱画像と、本文とは別にアップロードされた原本を読み取る。
async function readNoteAttachments(form, env) {
  const linkedImages = [];
  const dropped = [];
  const explicitPaths = new Set();
  for (const [key, file] of form) {
    const linked = key.startsWith("image:");
    if (!linked && key !== "attachment" && key !== "uploadedAttachment") continue;
    if (linkedImages.length + dropped.length >= 12) throw new RequestError(413, "添付は一度に12件までです。");
    if (key === "uploadedAttachment") {
      const object = typeof file === "string" && /^[a-f0-9]{32}$/.test(file) && await env.ORIGINALS.head(file);
      if (object?.customMetadata.noteAttachment !== "staged") {
        throw new RequestError(400, "添付のアップロードが完了していません。");
      }
      checkWebUploadSize(env, object.size);
      let path;
      try {
        path = entryPath(object.customMetadata.attachmentName);
      } catch {
        throw new RequestError(400, "添付ファイル名を確認してください。");
      }
      dropped.push({ id: object.key, path, type: object.customMetadata.mimeType, object });
      continue;
    }
    if (!(file instanceof File) || !file.size) throw new RequestError(400, "添付ファイルに内容がありません。");
    if (!linked) checkWebUploadSize(env, file.size);
    if (file.size > MAX_FILE_BYTES) throw new RequestError(413, "添付1件の上限は8 MiBです。");
    let path;
    try {
      path = entryPath(linked ? key.slice("image:".length) : file.name);
    } catch {
      throw new RequestError(400, "添付ファイル名を確認してください。");
    }
    if (path.length > (linked ? 512 : 480) || (linked && explicitPaths.has(path))) {
      throw new RequestError(400, "添付ファイル名が長すぎるか、重複しています。");
    }
    const data = new Uint8Array(await file.arrayBuffer());
    const pdf = data.subarray(0, 5).toHex() === "255044462d";
    const image = imageType(data);
    if (linked && !image) throw new RequestError(415, "同梱画像はPNG・JPEG・WebPに対応しています。");
    const type = image ?? (pdf ? "application/pdf" : file.type);
    const attachment = { id: await digest(data), path, data, type };
    if (linked) {
      explicitPaths.add(path);
      linkedImages.push(attachment);
    } else {
      dropped.push(attachment);
    }
  }
  return [...linkedImages, ...dropped];
}

// 同名の既存添付は上書きせず、同じ内容の再送は重複登録しない。
function newAttachmentPaths(uploads, existing = []) {
  const paths = new Map(existing.map(({ path, id }) => [path, id]));
  const additions = [];
  for (const upload of uploads) {
    let path = upload.path;
    for (let suffix = 2; paths.has(path) && paths.get(path) !== upload.id; suffix += 1) {
      path = upload.path.replace(/(\.[^./]+)?$/, ` (${suffix})$1`);
    }
    if (paths.has(path)) continue;
    paths.set(path, upload.id);
    additions.push({ ...upload, path });
  }
  return additions;
}

// 汎用のファイル登録とは別に、本文と添付を一件のメモとして受け付ける。
export async function saveWebNote(request, env) {
  const form = await readNoteForm(request);
  const format = form.get("format");
  const labels = form.has("labels") ? readNoteLabels(form.get("labels")) : [];
  const mimeType = Object.hasOwn(MIME_TYPES, format) ? MIME_TYPES[format] : null;
  const source = form.get("body");
  if (!mimeType || !(source instanceof File) || !source.name || !source.size) {
    throw new RequestError(400, "メモの形式と本文を指定してください。");
  }
  const limit = format === "text" ? MAX_FILE_BYTES : MAX_MARKUP_BYTES;
  if (source.size > limit) throw new RequestError(413, "メモ本文は" + limit / MIB + " MiBまでです。");
  const editor = form.get("editor") === "1";
  if (!editor) checkWebUploadSize(env, source.size);
  if (editor && source.size > MAX_EDIT_BYTES) throw new RequestError(413, "編集できる本文は128 KiBまでです。");
  const originalBytes = await source.arrayBuffer();
  const input = decodeBody(originalBytes);
  const fileName = source.name.replace(/[\/\\\x00-\x1f\x7f]/g, "_").slice(0, 120).toWellFormed();
  const attachments = newAttachmentPaths(await readNoteAttachments(form, env));
  const images = new Map(attachments.map((file) => [file.path, file]));
  const content = editor ? editedNoteContent(input, format, images) : input;
  const bytes = editor ? new TextEncoder().encode(content) : originalBytes;
  const projection = documentView(content, format, images);
  if (editor && (bytes.byteLength > MAX_EDIT_BYTES || byteSize(projection.text) > MAX_EDIT_BYTES)) {
    throw new RequestError(413, "編集できる本文は128 KiBまでです。");
  }
  const id = await originalId(JSON.stringify([
    "web-note", format, fileName, await digest(bytes),
    attachments.map(({ path, id: imageId }) => [path, imageId]).sort(),
  ]));
  const searchTextKey = "web-note-text/" + id;
  await env.ORIGINALS.put(searchTextKey, JSON.stringify([{ text: projection.text || fileName }]), {
    onlyIf: { etagDoesNotMatch: "*" },
  });
  const originals = new Map();
  for (const { id: imageId, path, data, type, object } of attachments) {
    if (!originals.has(imageId)) {
      originals.set(imageId, object ?? await storeOriginal(env, imageId, data, path.split("/").at(-1), type, {
        noteAttachment: "staged",
      }));
    }
  }
  const note = await storeOriginal(env, id, bytes, fileName, mimeType, { noteFormat: format, searchTextKey });
  const statements = [
    catalogStatement(env.DB, note),
    ...[...originals.values()].map((object) => catalogStatement(env.DB, object)),
    ...attachmentStatements(env.DB, id, attachments),
  ];
  if (labels.length) statements.push(env.DB.prepare(
    "UPDATE library_items SET labels_override = ? WHERE id = ? AND labels_override IS NULL",
  ).bind(JSON.stringify(labels), id));
  if (statements.length) await env.DB.batch(statements);
  return { note, attachments: [...originals.values()] };
}

// ブラウザーに原本のHTMLコードを渡さず、表示に必要な要素と画像参照だけを返す。
export async function loadWebNote(env, url, id) {
  const object = await env.ORIGINALS.get(id);
  const sourceFormat = originalFormat(object);
  if (!sourceFormat) {
    await object?.body.cancel();
    throw new RequestError(404, "メモが見つかりません。");
  }
  const [[edits, documents], results] = await Promise.all([
    env.DB.batch([
      env.DB.prepare("SELECT version, format, body, size, updated_at AS updatedAt FROM note_edits WHERE original_id = ?").bind(id),
      env.DB.prepare("SELECT labels, trashedAt FROM library_documents WHERE id = ?").bind(id),
    ]),
    noteAttachments(env, id),
  ]);
  const [edit] = edits.results;
  const [document] = documents.results;
  const format = edit?.format ?? sourceFormat;
  if (edit) await object.body.cancel();
  const content = edit?.body ?? await originalBody(env, object);
  const images = new Map(results.map((image) => [image.path, image]));
  const { nodes } = documentView(content, format, images);
  const attachments = await Promise.all(results.map(async ({ path, id: imageId }) => {
    const original = await env.ORIGINALS.head(imageId);
    return { ...await describeOriginal(env, url, original), path, fileName: path.split("/").at(-1) };
  }));
  return {
    format, nodes, attachments, labels: JSON.parse(document?.labels ?? "[]"),
    trashedAt: document?.trashedAt ?? null, version: edit?.version ?? null,
    editable: byteSize(content) <= MAX_EDIT_BYTES,
    updatedAt: edit?.updatedAt ?? object.uploaded.getTime(),
    size: (edit?.size ?? object.size) + attachments.reduce((sum, file) => sum + file.size, 0),
  };
}

// Webと既存のテキスト系インポートで同じ編集経路を使う。
export function originalFormat(object) {
  const { noteFormat, mimeType, fileName = "" } = object?.customMetadata ?? {};
  if (noteFormat) return noteFormat;
  if (object?.size > MAX_FILE_BYTES) return null;
  if (mimeType === MIME_TYPES.markdown || (mimeType === "application/octet-stream" && /\.m(?:d|arkdown)$/i.test(fileName))) return "markdown";
  if (mimeType === MIME_TYPES.html || (mimeType === "application/octet-stream" && /\.html?$/i.test(fileName))) return "html";
  if (mimeType === MIME_TYPES.text) return "text";
  return null;
}

// Keepが索引用に付けた添付名・ラベル・タイトルを編集欄から除く。
async function originalBody(env, object) {
  const text = decodeBody(await object.arrayBuffer());
  if (object.customMetadata?.source !== "google-keep") return text;
  const row = await env.DB.prepare("SELECT metadata FROM keep_notes WHERE id = ?").bind(object.key).first();
  if (!row) return text;
  const note = JSON.parse(row.metadata);
  let body = text;
  for (const suffix of [
    note.attachments?.length && "添付: " + note.attachments.map(({ fileName }) => fileName).join(", "),
    note.labels?.length && "ラベル: " + note.labels.join(", "),
  ]) {
    if (suffix && body.endsWith("\n\n" + suffix)) body = body.slice(0, -suffix.length - 2);
  }
  return note.title && body.startsWith(note.title + "\n\n") ? body.slice(note.title.length + 2) : body;
}

// メモと同梱ファイルの関係をパス順で取得する。
async function noteAttachments(env, id) {
  const { results } = await env.DB.prepare(
    `SELECT relation.path, relation.attachment_id AS id, item.mime_type AS type
     FROM note_attachments AS relation LEFT JOIN library_items AS item ON item.id = relation.attachment_id
     WHERE relation.note_id = ? ORDER BY relation.path`,
  ).bind(id).all();
  return results;
}

// 編集画面のマークアップを安全な表示要素に変換し、選択した形式で保存する。
export async function saveNoteEdit(request, env, note) {
  const sourceFormat = originalFormat(note);
  if (!sourceFormat) throw new RequestError(415, "この資料は本文を編集できません。");
  const multipart = /^multipart\/form-data\s*;/i.test(request.headers.get("content-type") ?? "");
  const form = multipart ? await readNoteForm(request) : null;
  const bytes = form ? null : await readBounded(request.body, MAX_EDIT_BYTES * 4);
  let value;
  try {
    value = JSON.parse(form ? form.get("changes") : decodeBody(bytes));
  } catch {
    throw new RequestError(400, "編集内容を読み取れませんでした。");
  }
  const { format: requestedFormat, content, version: expected, labels: labelInput, expectedLabels,
    removedAttachments = [] } = value ?? {};
  const hasContent = requestedFormat !== undefined || content !== undefined;
  const labels = labelInput === undefined ? null : readNoteLabels(labelInput);
  const uploads = form ? await readNoteAttachments(form, env) : [];
  if (!Array.isArray(removedAttachments) || removedAttachments.some((file) =>
    !file || typeof file.id !== "string" || typeof file.path !== "string" || !file.path
    || !/^(?:[0-9a-f]{32}|[0-9a-f]{64})$/.test(file.id))) {
    throw new RequestError(400, "取り外す添付を確認してください。");
  }
  const changesAttachments = uploads.length || removedAttachments.length;
  if ((!hasContent && !labels && !changesAttachments)
      || (hasContent && (!Object.hasOwn(MIME_TYPES, requestedFormat) || typeof content !== "string"))
      || (expected !== null && !/^[0-9a-f-]{36}$/.test(expected ?? ""))) {
    throw new RequestError(400, "本文の形式と編集元を確認してください。");
  }
  if (labels && (!Array.isArray(expectedLabels) || expectedLabels.some((label) => typeof label !== "string"))) {
    throw new RequestError(400, "変更前のラベルを確認してください。");
  }
  const id = note.key;
  const db = env.DB;
  const labelGuard = labels ? "AND (SELECT json(labels) FROM library_documents WHERE id = ?) = json(?)" : "";
  const labelBindings = labels ? [id, JSON.stringify(expectedLabels)] : [];
  const conflict = "別の画面でメモが更新されたか、ゴミ箱に移動されています。";
  const snapshot = changesAttachments ? await db.prepare(`
    SELECT edit.version, edit.format, edit.body FROM library_documents AS document
    LEFT JOIN note_edits AS edit ON edit.original_id = document.id
    WHERE document.id = ? AND document.trashedAt IS NULL
  `).bind(id).first() : null;
  if (changesAttachments && (!snapshot || snapshot.version !== expected)) throw new RequestError(409, conflict);
  const existing = hasContent || changesAttachments ? await noteAttachments(env, id) : [];
  // 指定されたメモと添付の関係だけを取り外す。
  const removalKeys = new Set(removedAttachments.map(({ id, path }) => JSON.stringify([id, path])));
  const removed = (file) => removalKeys.has(JSON.stringify([file.id, file.path]));
  const removals = existing.filter(removed);
  const retained = existing.filter((file) => !removed(file));
  const additions = newAttachmentPaths(uploads, retained);
  if (!hasContent && !additions.length && !removals.length) {
    if (!labels) return { saved: { id, version: expected }, attachments: [] };
    const saved = await db.prepare(`
      UPDATE library_items SET labels_override = ? WHERE id = ? AND trashed_at IS NULL
        AND (SELECT version FROM note_edits WHERE original_id = ?) IS ?
        ${labelGuard}
    `).bind(JSON.stringify(labels), id, id, expected, ...labelBindings).run();
    if (!saved.meta.changes) throw new RequestError(409, conflict);
    return { saved: { id, version: expected, labels }, attachments: [] };
  }
  if (hasContent && byteSize(content) > MAX_EDIT_BYTES) throw new RequestError(413, "編集できる本文は128 KiBまでです。");
  const images = new Map([...retained, ...additions].map((image) => [image.path, image]));
  const format = requestedFormat ?? snapshot?.format ?? sourceFormat;
  const body = hasContent ? editedNoteContent(content, format, images)
    : snapshot.body ?? await originalBody(env, await env.ORIGINALS.get(id));
  const { text } = documentView(body, format, images);
  const size = byteSize(body);
  if (size > MAX_EDIT_BYTES || byteSize(text) > MAX_EDIT_BYTES) {
    throw new RequestError(413, "編集できる本文は128 KiBまでです。");
  }
  const version = crypto.randomUUID();
  const now = Date.now();
  const guard = "EXISTS (SELECT 1 FROM note_edits WHERE original_id = ? AND version = ?)";
  const attachments = [];
  const originals = new Set();
  for (const file of additions) {
    if (originals.has(file.id)) continue;
    originals.add(file.id);
    attachments.push(file.object ?? await storeOriginal(env, file.id, file.data, file.path.split("/").at(-1), file.type, {
      noteAttachment: "staged",
    }));
  }
  const statements = [
    db.prepare(`
      INSERT INTO note_edits (original_id, version, format, body, search_text, size, updated_at)
      SELECT ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM library_documents WHERE id = ? AND trashedAt IS NULL)
        AND (SELECT version FROM note_edits WHERE original_id = ?) IS ?
        ${labelGuard}
      ON CONFLICT (original_id) DO UPDATE SET version = excluded.version, format = excluded.format,
        body = excluded.body, search_text = excluded.search_text, size = excluded.size, updated_at = excluded.updated_at
    `).bind(id, version, format, body, text, size, now, id, id, expected, ...labelBindings),
    db.prepare(`
      INSERT INTO original_index (original_id, state, updated_at)
      SELECT ?, ?, ? WHERE ${guard}
      ON CONFLICT (original_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at, run_token = NULL
    `).bind(id, text ? "indexed" : "skipped", now, id, version),
    db.prepare("DELETE FROM original_text WHERE original_id = ? AND " + guard).bind(id, id, version),
    db.prepare("INSERT INTO original_text (original_id, position, body) SELECT ?, 0, ? WHERE ? <> '' AND " + guard)
      .bind(id, text, text, id, version),
    db.prepare(`
      INSERT INTO semantic_index (original_id, state, updated_at)
      SELECT ?, 'pending', ? WHERE ${guard}
      ON CONFLICT (original_id) DO UPDATE SET state = 'pending', updated_at = excluded.updated_at, next_position = 0, run_token = NULL
    `).bind(id, now, id, version),
    db.prepare("DELETE FROM semantic_passages WHERE original_id = ? AND " + guard).bind(id, id, version),
  ];
  if (labels) statements.push(db.prepare(
    `UPDATE library_items SET labels_override = ? WHERE id = ? AND ${guard}`,
  ).bind(JSON.stringify(labels), id, id, version));
  statements.push(
    ...removals.map((file) => db.prepare(
      `DELETE FROM note_attachments WHERE note_id = ? AND path = ? AND attachment_id = ? AND ${guard}`,
    ).bind(id, file.path, file.id, id, version)),
    ...attachments.map((object) => catalogStatement(db, object, guard, [id, version])),
    ...attachmentStatements(db, id, additions, guard, [id, version]),
  );
  const [saved] = await db.batch(statements);
  if (!saved.meta.changes) throw new RequestError(409, conflict);
  return { saved: { id, version, format, ...(labels ? { labels } : {}) }, attachments };
}

// D1のサイズ制限には文字数ではなくUTF-8のバイト数を使う。
function byteSize(text) { return new TextEncoder().encode(text).length; }

// 編集欄のHTMLを安全なノードに変換し、選択された保存形式で組み立てる。
function editedNoteContent(content, format, images) {
  if (format === "text") return content;
  const { nodes } = documentView(content, "html", images);
  return nodes.map(format === "html" ? nodeHtml : nodeMarkdown).join("").trim();
}

// エディターで使う要素から、安全なHTMLの本文を生成する。
function nodeHtml(node) {
  const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  if (typeof node === "string") return escape(node);
  if (node.path) return `<img src="${node.path.split("/").map(encodeURIComponent).join("/")}" alt="${escape(node.alt)}">`;
  if (node.tag === "br" || node.tag === "hr") return "<" + node.tag + ">";
  return "<" + node.tag + ">" + node.children.map(nodeHtml).join("") + "</" + node.tag + ">";
}

// 基本の書式はMarkdown構文にし、表などはMarkdownが扱えるHTMLブロックで保つ。
function nodeMarkdown(node) {
  const escape = (text) => text.replace(/[\\`*_[\]<>#~!|+.-]/g, "\\$&");
  if (typeof node === "string") return escape(node);
  if (node.path) return "![" + escape(node.alt) + "](" + node.path.split("/").map(encodeURIComponent).join("/") + ")";
  const children = node.children.map(nodeMarkdown).join("");
  if (/^h[1-6]$/.test(node.tag)) return "\n\n" + "#".repeat(Number(node.tag[1])) + " " + children.trim() + "\n\n";
  if (node.tag === "p") return "\n\n" + children + "\n\n";
  if (["strong", "b", "em", "i", "del", "s"].includes(node.tag)) {
    const marker = ["strong", "b"].includes(node.tag) ? "**" : ["em", "i"].includes(node.tag) ? "*" : "~~";
    return marker + children + marker;
  }
  if (node.tag === "br") return "  \n";
  if (node.tag === "hr") return "\n\n---\n\n";
  return "\n\n" + nodeHtml(node) + "\n\n";
}

// UTF-8の本文を正規化せず読み取り、別形式は明示的に拒否する。
function decodeBody(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new RequestError(422, "メモ本文はUTF-8で保存してください。");
  }
}

// 同じ画像の内容を複数のメモから参照できるよう、内容のハッシュを使う。
async function digest(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
}

// 受信ヘッダーではなく、画像形式を識別する固定バイト列を確認する。
function imageType(bytes) {
  const hex = bytes.subarray(0, 12).toHex();
  if (hex.startsWith("89504e470d0a1a0a")) return "image/png";
  if (hex.startsWith("ffd8ff")) return "image/jpeg";
  if (hex.startsWith("52494646") && hex.endsWith("57454250") && hex.length === 24) return "image/webp";
  return null;
}

// 同梱画像のパスだけを解決し、外部URLや埋め込みデータは読み込まない。
function imagePath(src, images) {
  const origin = "https://note-files.invalid";
  if (!src || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(src.trim())) return;
  const url = URL.parse(src, origin + "/");
  if (!url || url.origin !== origin) return;
  try {
    const path = entryPath(decodeURIComponent(url.pathname.slice(1)));
    const type = images.get(path)?.type;
    if (images.has(path) && (!type || type.startsWith("image/"))) return path;
  } catch {
    // 同梱ファイルに解決できない画像には代替テキストだけを使う。
  }
}

// HTMLとMarkdownを同じ表示データと検索用テキストに変換する。
function documentView(content, format, images) {
  if (format === "text") return { nodes: [{ tag: "p", children: [content] }], text: content };
  const html = format === "markdown" ? marked.parse(content, { async: false }) : content;
  const text = [];
  const walk = (input, depth) => {
    const nodes = [];
    for (const node of input) {
      if (node.type === "text") {
        nodes.push(node.data);
        text.push(node.data);
      } else if (node.name && !OMIT.has(node.name)) {
        if (node.name === "img") {
          const alt = node.attribs.alt ?? "";
          const path = imagePath(node.attribs.src, images);
          if (alt) text.push(" ", alt, " ");
          if (path) nodes.push({ path, alt });
          else if (alt) nodes.push(alt);
        } else if (depth < 48) {
          const block = BLOCKS.has(node.name);
          if (block) text.push("\n");
          const children = walk(node.children ?? [], depth + 1);
          if (TAGS.has(node.name)) nodes.push({ tag: node.name, children });
          else if (block) nodes.push({ tag: "p", children });
          else for (const child of children) nodes.push(child);
          if (block) text.push("\n");
        }
      }
    }
    return nodes;
  };
  const nodes = walk(parseDocument(html).children, 0);
  return { nodes, text: text.join("").replace(/[\t\r ]+/g, " ").trim() };
}
