import { parseDocument } from "htmlparser2";
import { marked } from "marked";
import { documentView as parseDocumentView, NOTE_MIME_TYPES as MIME_TYPES, serializeEditedNote } from "./document-view.js";
import { entryPath } from "./import-archive.js";
import { attachmentStatements } from "./note-attachments.js";
import { catalogStatement, originalPurgePending } from "./library-store.js";
import { invalidateSemantic, searchSourceStatements } from "./search-data.js";
import { parseNoteLabels } from "./note-labels.js";
import { noteImagePath } from "./note-image-path.js";
import { describeOriginal, fetchAttachment, originalId, readBounded, RequestError, storeOriginal } from "./originals.js";
import { checkWebUploadSize } from "./web-uploads.js";

// MarkdownとHTMLの解析は1 MiB、原本1件は8 MiB、リクエスト全体は24 MiBまでに抑える。
const MIB = 1024 ** 2;
const MAX_MARKUP_BYTES = MIB;
const MAX_FILE_BYTES = 8 * MIB;
const MAX_REQUEST_BYTES = 24 * MIB;
// 編集版と検索用テキストをD1のバッチ内で更新できる大きさに抑える。
const MAX_EDIT_BYTES = 128 * 1024;
// ChatGPTのコピーに含まれる配信画像は、専用の添付パスで本文と対応づける。
const CHATGPT_IMAGE_HOST = "images.openai.com";
const CHATGPT_IMAGE_DIRECTORY = "chatgpt-images/";
const IMAGE_EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const OMIT_IMAGE_REFERENCES = new Set("script style head iframe object embed template noscript svg math video audio canvas".split(" "));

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
async function readNoteAttachments(form, env, existingCount = 0) {
  const linkedImages = [];
  const dropped = [];
  const explicitPaths = new Set();
  for (const [key, file] of form) {
    const linked = key.startsWith("image:");
    if (!linked && key !== "attachment" && key !== "uploadedAttachment") continue;
    if (existingCount + linkedImages.length + dropped.length >= 12) throw new RequestError(413, "添付は一度に12件までです。");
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

// 一覧にあるファイルを、原本IDが同じまま新規メモの添付にする。
async function readExistingNoteAttachment(form, env) {
  if (!form.has("existingAttachment")) return [];
  const ids = form.getAll("existingAttachment");
  const [id] = ids;
  if (ids.length !== 1 || typeof id !== "string" || !/^(?:[a-f0-9]{32}|[a-f0-9]{64})$/.test(id)) {
    throw new RequestError(400, "正しい原本IDを指定してください。");
  }
  const file = await env.DB.prepare(`
    SELECT mimeType FROM current_library_documents WHERE id = ? AND trashedAt IS NULL
  `).bind(id).first();
  const metadata = file && (await env.ORIGINALS.head(id))?.customMetadata;
  if (!metadata || metadata.noteFormat || Object.values(MIME_TYPES).includes(file.mimeType)) {
    throw new RequestError(404, "資料が見つかりません。");
  }
  let path;
  try {
    path = entryPath(metadata.fileName);
  } catch {
    path = `attachment/${id}`;
  }
  return [{ id, path, type: file.mimeType }];
}

// 同名・同内容の添付も、ドロップされた回数ごとに別のパスで関連付ける。
function newAttachmentPaths(uploads, existing = []) {
  const paths = new Map(existing.map(({ path, id }) => [path, id]));
  const additions = [];
  for (const upload of uploads) {
    let path = upload.path;
    for (let suffix = 2; paths.has(path); suffix += 1) {
      const separator = upload.path.lastIndexOf("/");
      path = upload.path.slice(0, separator + 1) + `.mitama-attachment-${suffix}/`
        + upload.path.slice(separator + 1);
    }
    paths.set(path, upload.id);
    additions.push({ ...upload, path });
  }
  return additions;
}

// 汎用のファイル登録とは別に、本文と添付を一件のメモとして受け付ける。
export async function saveWebNote(request, env) {
  return saveNote(await readNoteForm(request), env);
}

// MCPのタイトルと本文を、Webと同じメモの保存処理に渡す。
export async function saveMcpNote(args, env) {
  const title = typeof args?.title === "string" ? args.title.trim() : "";
  const body = args?.body;
  const { format = "text", images = [], image_paths: paths = [] } = args ?? {};
  if (!title || title.length > 120 || typeof body !== "string" || !body.trim()) {
    throw new RequestError(400, "タイトルは1〜120文字で、空でないメモ本文を指定してください。");
  }
  if ((format !== "text" && format !== "markdown") || !Array.isArray(images) || !Array.isArray(paths)
      || images.length !== paths.length || images.length > 12 || (format === "text" && images.length)) {
    throw new RequestError(400, "画像を含む回答にはMarkdownと、画像ごとの相対パスを指定してください。");
  }
  if (byteSize(body) > MAX_EDIT_BYTES) throw new RequestError(413, "編集できる本文は128 KiBまでです。");

  const form = new FormData();
  form.set("format", format);
  form.set("editor", format === "markdown" ? "source" : "1");
  form.set("body", new File([body], title, { type: MIME_TYPES[format] }));
  if (format === "markdown") {
    await appendMcpImages(form, body, images, paths, env);
  }
  return saveNote(form, env, format === "markdown");
}

// コードや非表示の要素を除き、ChatGPTの配信画像を参照順に集める。
function chatGptImageReferences(body, format) {
  const html = format === "markdown" ? marked.parse(body, { async: false, gfm: true }) : body;
  const references = new Map();
  const pending = [...parseDocument(html).children].reverse();
  while (pending.length) {
    const node = pending.pop();
    if (OMIT_IMAGE_REFERENCES.has(node.name)) continue;
    const reference = node.name === "img" ? node.attribs.src : node.name === "a" ? node.attribs.href : undefined;
    const url = reference && URL.parse(reference);
    if (url?.protocol === "https:" && url.hostname === CHATGPT_IMAGE_HOST && !url.port && !url.username && !url.password
        && /^\/static-rsc-\d+\/[A-Za-z0-9_-]+$/.test(url.pathname)) {
      url.hash = "";
      references.set(reference.trim(), url.href);
    }
    for (let index = (node.children?.length ?? 0) - 1; index >= 0; index--) pending.push(node.children[index]);
  }
  return references;
}

// 配信先を基に、元のURLから同じ添付を開き直せるパスを作る。
async function chatGptImagePath(url) {
  return CHATGPT_IMAGE_DIRECTORY + (await originalId(url)).slice(0, 32) + ".";
}

// 渡された画像と本文内の参照を照合し、取得できた原本をまとめて保存処理へ渡す。
async function appendMcpImages(form, body, images, paths, env) {
  const sources = new Map();
  for (const [index, file] of images.entries()) {
    let path;
    try { path = entryPath(paths[index]); } catch {}
    if (!path || path.length > 512 || sources.has(path)
        || typeof file?.file_id !== "string" || !file.file_id.trim() || typeof file.download_url !== "string") {
      throw new RequestError(400, "各画像に原本ファイルと重複しない相対パスを指定してください。");
    }
    sources.set(path, file);
  }
  const referenced = new Set();
  const copiedReferences = chatGptImageReferences(body, "markdown");
  const copiedUrls = new Set(copiedReferences.values());
  if (copiedUrls.size + sources.size > 12) throw new RequestError(413, "添付は一度に12件までです。");
  let unresolved = false;
  parseDocumentView(body, "markdown", (src) => {
    const path = imagePath(src, sources);
    if (path) referenced.add(path);
    else if (!copiedReferences.has(src?.trim())) unresolved = true;
    return path;
  });
  if (unresolved || referenced.size !== sources.size) {
    throw new RequestError(400, "本文の画像と同梱ファイルが一致しません。画像の原本と、本文で参照する相対パスを確認してください。");
  }
  let size = byteSize(body);
  for (const [path, file] of sources) {
    const { bytes } = await fetchAttachment(file.download_url, env, fetch).catch((error) => {
      if (error instanceof RequestError && error.status === 400) {
        const source = URL.parse(file.download_url);
        const host = source?.hostname || "ホストなし";
        const protocol = source?.protocol || "絶対URLなし";
        throw new RequestError(400, "画像の取得先を確認できません（" + protocol + " " + host + "）。");
      }
      throw error;
    });
    size += bytes.byteLength;
    if (size > MAX_REQUEST_BYTES) throw new RequestError(413, "メモと添付の合計は24 MiBまでです。");
    form.append("image:" + path, new File([bytes], path.split("/").at(-1)));
  }
  for (const url of copiedUrls) {
    const { bytes } = await fetchAttachment(url, { FILE_DOWNLOAD_HOSTS: CHATGPT_IMAGE_HOST }, fetch);
    const extension = IMAGE_EXTENSIONS[imageType(bytes)];
    if (!extension) throw new RequestError(415, "コピーした画像はPNG・JPEG・WebPに対応しています。");
    size += bytes.byteLength;
    if (size > MAX_REQUEST_BYTES) throw new RequestError(413, "メモと添付の合計は24 MiBまでです。");
    const path = await chatGptImagePath(url) + extension;
    form.append("image:" + path, new File([bytes], path.split("/").at(-1)));
  }
}

// メモと添付の保存、検索用テキストの準備を共有する。
async function saveNote(form, env, preserveLayout = false) {
  const format = form.get("format");
  const labels = form.has("labels") ? readNoteLabels(form.get("labels")) : [];
  const mimeType = Object.hasOwn(MIME_TYPES, format) ? MIME_TYPES[format] : null;
  const source = form.get("body");
  if (!mimeType || !(source instanceof File) || !source.name || !source.size) {
    throw new RequestError(400, "メモの形式と本文を指定してください。");
  }
  const limit = format === "text" ? MAX_FILE_BYTES : MAX_MARKUP_BYTES;
  if (source.size > limit) throw new RequestError(413, "メモ本文は" + limit / MIB + " MiBまでです。");
  const editorMode = form.get("editor");
  const sourceEditor = editorMode === "source" && format !== "text";
  const editor = editorMode === "1" || sourceEditor;
  if (!editor) checkWebUploadSize(env, source.size);
  if (editor && source.size > MAX_EDIT_BYTES) throw new RequestError(413, "編集できる本文は128 KiBまでです。");
  const originalBytes = await source.arrayBuffer();
  const input = decodeBody(originalBytes);
  const fileName = source.name.replace(/[\/\\\x00-\x1f\x7f]/g, "_").slice(0, 120).toWellFormed();
  const existing = await readExistingNoteAttachment(form, env);
  const attachments = [...existing, ...newAttachmentPaths(await readNoteAttachments(form, env, existing.length), existing)];
  const images = new Map(attachments.map((file) => [file.path, file]));
  const content = editor && !sourceEditor ? editedNoteContent(input, format, images) : input;
  const bytes = editor && !sourceEditor ? new TextEncoder().encode(content) : originalBytes;
  const projection = documentView(content, format, images);
  if (editor && (bytes.byteLength > MAX_EDIT_BYTES || byteSize(projection.text) > MAX_EDIT_BYTES)) {
    throw new RequestError(413, "編集できる本文は128 KiBまでです。");
  }
  const id = await originalId(JSON.stringify([
    preserveLayout ? "mcp-markdown" : "web-note", format, fileName, await digest(bytes),
    attachments.map(({ path, id: imageId }) => [path, imageId]).sort(),
  ]));
  // 同じメモの再送では旧形式の添付IDも引き継ぎ、別メモの添付とは区別する。
  const previousAttachments = await noteAttachments(env, id);
  for (const file of attachments.slice(existing.length)) {
    if (file.object) continue;
    const previous = previousAttachments.find((item) => item.path === file.path && item.id === file.id);
    if (!previous) file.id = await originalId(JSON.stringify(["note-attachment", id, file.path, file.id]));
  }
  const originals = new Map();
  for (const { id: imageId, path, data, type, object } of attachments.slice(existing.length)) {
    if (!originals.has(imageId)) {
      originals.set(imageId, object ?? await storeOriginal(env, imageId, data, path.split("/").at(-1), type, {
        noteAttachment: "staged",
      }));
    }
  }
  const note = await storeOriginal(env, id, bytes, fileName, mimeType, {
    noteFormat: format, ...(preserveLayout ? { notePresentation: "markdown" } : {}),
  });
  const statements = [
    catalogStatement(env.DB, note),
    ...searchSourceStatements(env.DB, id, [{ text: projection.text || fileName }]),
    ...[...originals.values()].map((object) => catalogStatement(env.DB, object)),
    ...attachmentStatements(env.DB, id, attachments),
    ...[...new Set(attachments.map((file) => file.id))].map((attachmentId) => env.DB.prepare(
      "UPDATE library_items SET attachment_only = 1, keep_standalone = 0 WHERE id = ?",
    ).bind(attachmentId)),
  ];
  if (labels.length) statements.push(env.DB.prepare(
    "UPDATE library_items SET labels_override = ? WHERE id = ? AND labels_override IS NULL",
  ).bind(JSON.stringify(labels), id));
  if (statements.length) await env.DB.batch(statements);
  return { note, attachments: [...originals.values()] };
}

// ブラウザーに原本のHTMLコードを渡さず、表示に必要な要素と画像参照だけを返す。
export async function loadWebNote(env, url, id) {
  if (await originalPurgePending(env, id)) throw new RequestError(404, "メモが見つかりません。");
  const object = await env.ORIGINALS.get(id);
  const sourceFormat = originalFormat(object);
  if (!sourceFormat) {
    await object?.body.cancel();
    throw new RequestError(404, "メモが見つかりません。");
  }
  const [[edits, documents], results] = await Promise.all([
    env.DB.batch([
      env.DB.prepare("SELECT version, format, body, size, updated_at AS updatedAt FROM note_edits WHERE original_id = ?").bind(id),
      env.DB.prepare(`
        SELECT document.labels, document.trashedAt, item.pinned_at AS pinnedAt
        FROM library_documents AS document JOIN library_items AS item ON item.id = document.id
        WHERE document.id = ?
      `).bind(id),
    ]),
    noteAttachments(env, id),
  ]);
  const [edit] = edits.results;
  const [document] = documents.results;
  const format = edit?.format ?? sourceFormat;
  if (edit) await object.body.cancel();
  const content = edit?.body ?? await originalBody(env, object);
  const images = new Map(results.map((image) => [image.path, image]));
  const preserveLayout = object.customMetadata.notePresentation === "markdown";
  const imageReferences = new Map();
  if (preserveLayout && format !== "text" && results.some(({ path }) => path.startsWith(CHATGPT_IMAGE_DIRECTORY))) {
    for (const [reference, url] of chatGptImageReferences(content, format)) {
      const prefix = await chatGptImagePath(url);
      const path = Object.values(IMAGE_EXTENSIONS).map((extension) => prefix + extension).find((candidate) => images.has(candidate));
      if (path) {
        const references = imageReferences.get(path) ?? [];
        references.push(reference);
        imageReferences.set(path, references);
      }
    }
  }
  const { nodes } = documentView(content, format, images);
  const attachments = await Promise.all(results.map(async ({ path, id: imageId }) => {
    const original = await env.ORIGINALS.head(imageId);
    const references = imageReferences.get(path);
    return {
      ...await describeOriginal(env, url, original), path, fileName: path.split("/").at(-1),
      ...(references ? { imageReferences: references } : {}),
    };
  }));
  return {
    format, nodes, attachments, labels: JSON.parse(document?.labels ?? "[]"),
    ...(format !== "text" ? { source: content } : {}),
    ...(preserveLayout ? { preserveLayout: true } : {}),
    trashedAt: document?.trashedAt ?? null, pinnedAt: document?.pinnedAt ?? null, version: edit?.version ?? null,
    editable: byteSize(content) <= MAX_EDIT_BYTES,
    updatedAt: edit?.updatedAt ?? object.uploaded.getTime(),
    size: (edit?.size ?? object.size) + attachments.reduce((sum, file) => sum + file.size, 0),
  };
}

// 一覧カード向けに本文の先頭だけを返し、添付情報は読み込まない。
export async function loadWebNoteCardPreview(env, id) {
  if (await originalPurgePending(env, id)) throw new RequestError(404, "メモが見つかりません。");
  const object = await env.ORIGINALS.get(id);
  const sourceFormat = originalFormat(object);
  if (!sourceFormat) {
    await object?.body.cancel();
    throw new RequestError(404, "メモが見つかりません。");
  }
  const edit = await env.DB.prepare(
    "SELECT format, body FROM note_edits WHERE original_id = ?",
  ).bind(id).first();
  if (edit) await object.body.cancel();
  const content = edit?.body ?? await originalBody(env, object);
  let sourceEnd = Math.min(content.length, 8192);
  if (sourceEnd < content.length && /[\uD800-\uDBFF]/.test(content[sourceEnd - 1])) sourceEnd -= 1;
  const source = content.slice(0, sourceEnd);
  return { format: edit?.format ?? sourceFormat, source, truncated: content.length > source.length };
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
  const { format: requestedFormat, content, contentType, version: expected, labels: labelInput, expectedLabels,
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
      || (contentType !== undefined && (contentType !== "source" || !hasContent || requestedFormat === "text"))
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
  // 内容が同じでも、別メモや別の位置に追加された添付は別の原本として保存する。
  for (const file of additions) {
    if (!file.object) file.id = await originalId(JSON.stringify(["note-attachment", id, file.path, file.id]));
  }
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
  const body = hasContent
    ? contentType === "source" ? content : editedNoteContent(content, format, images)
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
    invalidateSemantic(db, id, guard, [id, version]),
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
    ...[...new Set(additions.map((file) => file.id))].map((attachmentId) => db.prepare(
      `UPDATE library_items SET attachment_only = 1, keep_standalone = 0 WHERE id = ? AND ${guard}`,
    ).bind(attachmentId, id, version)),
  );
  const [saved] = await db.batch(statements);
  if (!saved.meta.changes) throw new RequestError(409, conflict);
  return { saved: { id, version, format, ...(labels ? { labels } : {}) }, attachments };
}

// D1のサイズ制限には文字数ではなくUTF-8のバイト数を使う。
function byteSize(text) { return new TextEncoder().encode(text).length; }

// 保存時は同梱画像のパスを解決してから本文を出力する。
function editedNoteContent(content, format, images) {
  return serializeEditedNote(content, format, (src) => imagePath(src, images));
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
  try {
    const path = entryPath(noteImagePath(src));
    const type = images.get(path)?.type;
    if (images.has(path) && (!type || type.startsWith("image/"))) return path;
  } catch {
    // 同梱ファイルに解決できない画像には代替テキストだけを使う。
  }
}

// 保存済みメモの同梱画像を解決して、本文と検索用テキストを生成する。
function documentView(content, format, images) {
  return parseDocumentView(content, format, (src) => imagePath(src, images));
}
