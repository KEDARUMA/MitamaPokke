import { RequestError } from "./originals.js";
import { readImportedSections } from "./imported-notes.js";
import { searchableOriginal } from "./library-store.js";

// 途中で止まった処理の再実行を許すまでの時間。
const INDEX_LEASE_MS = 5 * 60 * 1000;

// D1の1行あたりのサイズを抑え、検索語が分割位置をまたぐ場合にも対応する。
const CHUNK_SIZE = 128 * 1024;
const MAX_QUERY_LENGTH = 120;
const CHUNK_OVERLAP = MAX_QUERY_LENGTH * 2;
// 添付をメモに集約する前に、複数添付で候補枠が埋まらないよう確保する。
const SEARCH_LIMIT = 130;

// ファイル名で識別する拡張子と、内容をテキストとして扱うメディア型。
const TEXT_EXTENSION = /\.(txt|md|markdown|csv|tsv|json|xml|log)$/i;
const TEXT_APPLICATION = /^application\/(json|xml|[^/]+\+(json|xml))$/i;

// 既存の原本は状態を確認するだけで索引化を始めない。
export async function indexStatus(env, id) {
  try {
    const record = await env.DB.prepare(
      "SELECT state FROM original_index WHERE original_id = ?",
    ).bind(id).first();
    return record?.state ?? "not_indexed";
  } catch {
    return "unavailable";
  }
}

// 保存済み原本の索引処理を登録し、レスポンスの返却後も実行できるようにする。
export async function scheduleIndex(env, context, id) {
  try {
    await env.DB.prepare(`
      INSERT INTO original_index (original_id, state, updated_at) VALUES (?, 'pending', ?)
      ON CONFLICT (original_id) DO UPDATE SET state = 'pending', updated_at = excluded.updated_at
      WHERE original_index.state = 'failed'
    `).bind(id, Date.now()).run();
  } catch {
    return "unavailable";
  }
  const state = await indexStatus(env, id);
  if (state === "pending" || state === "processing") {
    context.waitUntil(indexOriginal(env, id).catch(() => {
      console.error("索引化の状態を保存できませんでした。");
    }));
  }
  return state;
}

// 一度に一つの処理だけが同じ原本の索引を更新する。
async function indexOriginal(env, id) {
  const now = Date.now();
  const token = crypto.randomUUID();
  const claim = await env.DB.prepare(`
    UPDATE original_index
    SET state = 'processing', updated_at = ?, run_token = ?
    WHERE original_id = ?
      AND (state IN ('pending', 'failed') OR (state = 'processing' AND updated_at <= ?))
  `).bind(now, token, id, now - INDEX_LEASE_MS).run();
  if (claim.meta.changes === 0) return;

  try {
    const object = await env.ORIGINALS.get(id);
    if (!object) throw new Error("原本がありません。");
    const derived = await readImportedSections(env, object);
    if (derived) await object.body.cancel();
    const body = derived ? null : await extractText(object);
    await storeIndex(env.DB, id, token, derived ?? (body === null ? [] : [{ text: body }]));
  } catch {
    await finishIndex(env.DB, id, token, "failed").run();
  }
}

// テキスト形式を読み込み、文字化けや制御文字を含むデータは索引対象から外す。
export async function extractText(object) {
  const { fileName = "", mimeType = "" } = object.customMetadata ?? {};
  const isText = mimeType.startsWith("text/") || TEXT_APPLICATION.test(mimeType)
    || (mimeType === "application/octet-stream" && TEXT_EXTENSION.test(fileName));
  if (!isText || object.size > 8 * 1024 ** 2) {
    await object.body.cancel();
    return null;
  }

  const bytes = new Uint8Array(await object.arrayBuffer());
  let encoding = "utf-8";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";

  try {
    const content = new TextDecoder(encoding, { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
    return /[\u0000-\u0008\u000e-\u001f]/.test(content) ? null : content;
  } catch {
    return null;
  }
}

// 古い処理の結果が新しい処理を上書きしないよう実行トークンを照合する。
function finishIndex(db, id, token, state) {
  return db.prepare(`
    UPDATE original_index SET state = ?, updated_at = ?, run_token = NULL
    WHERE original_id = ? AND run_token = ?
  `).bind(state, Date.now(), id, token);
}

// 分割データと完了状態を一つのD1バッチで保存する。
async function storeIndex(db, id, token, sections) {
  const ownsRun = "EXISTS (SELECT 1 FROM original_index WHERE original_id = ? AND run_token = ?)";
  const statements = [
    db.prepare("DELETE FROM original_text WHERE original_id = ? AND " + ownsRun).bind(id, id, token),
  ];
  const insert = db.prepare(
    "INSERT INTO original_text (original_id, position, body, document_page) SELECT ?, ?, ?, ? WHERE " + ownsRun,
  );
  let position = 0;
  for (const { text: body, location } of sections) {
    for (let offset = 0; offset < body.length;) {
      let end = Math.min(offset + CHUNK_SIZE, body.length);
      if (isLowSurrogate(body.charCodeAt(end))) end -= 1;
      statements.push(insert.bind(id, position++, body.slice(offset, end), location?.page ?? null, id, token));
      if (end === body.length) break;
      offset = end - CHUNK_OVERLAP;
      if (isLowSurrogate(body.charCodeAt(offset))) offset -= 1;
    }
  }
  statements.push(finishIndex(db, id, token, sections.length ? "indexed" : "skipped"));
  await db.batch(statements);
}

// UTF-16で文字を分割しないよう、境界の下位サロゲートを検出する。
function isLowSurrogate(value) {
  return value >= 0xdc00 && value <= 0xdfff;
}

// 部分一致と意味検索で同じ形式の検索語を受け付ける。
export function validateSearchQuery(value) {
  const query = typeof value === "string" ? value.trim() : "";
  if (!query || query.length > MAX_QUERY_LENGTH || query.includes("\u0000")) {
    throw new RequestError(400, "検索語は1〜120文字で指定してください。");
  }
  return query;
}

// 本文・説明文・ファイル名・ラベルを、検索結果と一致の内訳で共用する。
const TEXT_SEARCH_CONTENT = `
    WITH needle AS (SELECT lower(?) AS value), indexed_content AS (
      SELECT text.original_id AS id, text.body, state.updated_at, text.position, 0 AS priority,
        CASE WHEN text.document_page IS NOT NULL THEN json_object('page', text.document_page) END AS location
      FROM original_text AS text JOIN original_index AS state ON state.original_id = text.original_id
      WHERE state.state = 'indexed'
      UNION ALL
      SELECT passage.original_id, passage.search_text, state.updated_at, passage.position, 1,
        passage.document_location
      FROM semantic_passages AS passage JOIN semantic_index AS state ON state.original_id = passage.original_id
      WHERE state.state = 'indexed' AND passage.start_seconds IS NULL AND passage.search_text IS NOT NULL
    ), metadata_content AS (
      SELECT item.id, item.file_name, item.uploaded_at, 0, 2, NULL
      FROM library_items AS item WHERE item.attachment_only = 0
      UNION ALL
      SELECT child.id, relation.path, child.uploaded_at, 0, 2, NULL
      FROM note_attachments AS relation JOIN library_items AS child ON child.id = relation.attachment_id
      JOIN library_items AS parent ON parent.id = relation.note_id WHERE parent.trashed_at IS NULL
      UNION ALL
      SELECT document.id, document.name, document.updatedAt, 0, 2, NULL FROM current_library_documents AS document
      UNION ALL
      SELECT document.id, label.value, document.updatedAt, 0, 3, NULL
      FROM current_library_documents AS document, json_each(document.labels) AS label WHERE label.type = 'text'
    ), content AS (
      SELECT * FROM indexed_content UNION ALL SELECT * FROM metadata_content
    )
`;

// D1の検索索引から、資料ごとに最初の一致箇所を返す。
export async function findIndexedText(env, query) {
  const { results } = await env.DB.prepare(`
    ${TEXT_SEARCH_CONTENT}, matches AS (
      SELECT content.*, instr(lower(content.body), needle.value) AS hit,
        row_number() OVER (PARTITION BY content.id ORDER BY content.priority, content.position) AS rank
      FROM content, needle
      WHERE instr(lower(content.body), needle.value) > 0 AND ${searchableOriginal("content.id")}
    )
    SELECT id, substr(body, max(1, hit - 40), 200) AS excerpt, location
    FROM matches WHERE rank = 1
    ORDER BY updated_at DESC, id ASC LIMIT ?
  `).bind(query, SEARCH_LIMIT).all();
  return results.map(({ location, ...result }) => ({
    ...result,
    ...(location ? { location: JSON.parse(location) } : {}),
  }));
}

// 表示対象の資料について、件数上限を適用せず部分一致の有無を求める。
export async function findPartialMatchIds(env, query, ids) {
  const { results } = await env.DB.prepare(`
    ${TEXT_SEARCH_CONTENT}
    SELECT DISTINCT content.id FROM content, needle
    WHERE content.id IN (SELECT value FROM json_each(?))
      AND instr(lower(content.body), needle.value) > 0 AND ${searchableOriginal("content.id")}
  `).bind(query, JSON.stringify(ids)).all();
  return new Set(results.map(({ id }) => id));
}
