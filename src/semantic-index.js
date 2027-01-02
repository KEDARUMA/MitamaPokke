import { documentKind, extractDocument } from "./document-index.js";
import { DOCUMENT_ID } from "./document-link.js";
import { readImportedSections } from "./imported-notes.js";
import { searchableOriginal } from "./library-store.js";
import { RequestError } from "./originals.js";
import { DIRECT_MEDIA_INDEX_VERSION, directMediaFormat, indexOriginalMedia } from "./media-index.js";
import { extractText } from "./text-index.js";
import { findVectorOriginals, vectorSearchEnabled } from "./vector-index.js";
import { embedText, indexImage, semanticEnabled } from "./workers-ai.js";

// 推論の入力量を抑えつつ、文脈が区切りをまたぐ場合に備える。
const PASSAGE_SIZE = 1200;
const DOCUMENT_PASSAGE_SIZE = 600;
const PASSAGE_OVERLAP = 160;
const BATCH_SIZE = 12;
const JOB_LEASE_MS = 5 * 60 * 1000;
const PAGE_SIZE = 128;
// 複数の添付が同じメモにまとまることを考慮した検索候補数。
const RESULT_LIMIT = 130;
// 画像の説明文などを含む索引を、以前のベクトルだけの索引と区別する。
export const SEARCH_CONTENT_VERSION = 1;
// 日本語の架空サンプルで関連資料と無関係な資料を比べて決めた初期値。
const MIN_SIMILARITY = { text: 0.696, image: 0.648, audio: 0.64, video: 0.64 };
// 直接推論に渡す画像形式。MIME不明の場合は拡張子を使う。
const IMAGE_MIME_TYPES = new Map([
  ["png", "image/png"], ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["webp", "image/webp"],
]);

// 設定を有効にした環境だけ、意味索引の状態を返す。
export async function semanticIndexStatus(env, id) {
  if (!semanticEnabled(env)) return "disabled";
  try {
    const row = await env.DB.prepare("SELECT state FROM semantic_index WHERE original_id = ?")
      .bind(id).first();
    return row?.state ?? "not_indexed";
  } catch {
    return "unavailable";
  }
}

// 原本の保存後に意味索引を作り、失敗時は最後の保存済み断片から再開する。
export async function scheduleSemanticIndex(env, context, object) {
  if (!semanticEnabled(env)) return "disabled";
  const id = object.key;
  const media = directMediaFormat(object.customMetadata);
  const version = media ? DIRECT_MEDIA_INDEX_VERSION : SEARCH_CONTENT_VERSION;
  const now = Date.now();
  try {
    await env.DB.prepare(`
      INSERT INTO semantic_index (original_id, state, updated_at, content_version) VALUES (?, 'pending', ?, ?)
      ON CONFLICT (original_id) DO UPDATE SET state = 'pending', updated_at = excluded.updated_at,
        next_position = CASE WHEN semantic_index.content_version < excluded.content_version THEN 0 ELSE next_position END,
        content_version = excluded.content_version, run_token = NULL, error = NULL
      WHERE semantic_index.state = 'failed' OR (semantic_index.state = 'skipped' AND ? = 1)
        OR semantic_index.content_version < excluded.content_version
        OR (semantic_index.state = 'processing' AND semantic_index.updated_at <= ?)
    `).bind(id, now, version, Number(Boolean(
      imageMimeType(object) || documentKind(env, object)
        || object.customMetadata?.searchTextKey || object.customMetadata?.noteFormat,
    )), now - JOB_LEASE_MS).run();
  } catch {
    return "unavailable";
  }
  const state = await semanticIndexStatus(env, id);
  if (media && env.IMPORT_QUEUE && state === "pending") {
    try {
      await env.IMPORT_QUEUE.send({ kind: "media-index", id });
    } catch {
      await env.DB.prepare(`
        UPDATE semantic_index SET state = 'failed', error = ?, updated_at = ?
        WHERE original_id = ? AND state = 'pending'
      `).bind("音声・動画の索引処理を予約できませんでした。", Date.now(), id).run();
      return semanticIndexStatus(env, id);
    }
    return state;
  }
  if (state === "pending" || state === "processing") {
    if (media && env.IMPORT_QUEUE) return state;
    context.waitUntil(indexSemanticOriginal(env, id).catch(() => {
      console.error("意味索引の処理状態を保存できませんでした。");
    }));
  }
  return state;
}

// 既存のキューで原本の索引化を実行し、一時的な失敗を再試行する。
export async function consumeMediaIndexQueue(env, message) {
  const { id } = message.body;
  if (!semanticEnabled(env) || typeof id !== "string" || !DOCUMENT_ID.test(id)) return;
  await indexSemanticOriginal(env, id);
  const state = await semanticIndexStatus(env, id);
  if (state === "processing") message.retry({ delaySeconds: 60 });
  if (state === "failed" && message.attempts < 4) message.retry({ delaySeconds: 60 });
}

// 原本単位で排他し、成功したバッチの進み具合をD1に記録する。
async function indexSemanticOriginal(env, id) {
  const db = env.DB;
  const time = Date.now();
  const token = crypto.randomUUID();
  const job = await db.prepare(`
    UPDATE semantic_index SET state = 'processing', updated_at = ?, run_token = ?
    WHERE original_id = ? AND (
      state IN ('pending', 'failed') OR (state = 'processing' AND updated_at <= ?)
    )
    RETURNING next_position
  `).bind(time, token, id, time - JOB_LEASE_MS).first();
  if (!job) return;

  try {
    const object = await env.ORIGINALS.get(id);
    if (!object) throw new Error("原本がありません。");
    const mimeType = imageMimeType(object);
    if (mimeType) {
      if (job.next_position === 0) {
        const image = await indexImage(env, object, mimeType);
        if (!await storeBatch(db, id, token, 0, [{ ...image, modality: "image" }])) return;
      } else {
        await object.body.cancel();
      }
      await finishJob(db, id, token, "indexed");
      return;
    }
    const media = directMediaFormat(object.customMetadata);
    if (media) {
      if (job.next_position === 0) {
        const match = await indexOriginalMedia(env, object, media);
        if (match && !await storeBatch(db, id, token, 0, [match])) return;
        await finishJob(db, id, token, match ? "indexed" : "skipped");
      } else {
        await object.body.cancel();
        await finishJob(db, id, token, "indexed");
      }
      return;
    }
    const kind = documentKind(env, object);
    const derived = await readImportedSections(env, object);
    if (derived) await object.body.cancel();
    const sections = derived ?? (kind ? await extractDocument(env, object, kind) : [{ text: await extractText(object) }]);
    const metadata = await db.prepare("SELECT name, labels FROM current_library_documents WHERE id = ?").bind(id).first();
    const title = [metadata?.name ?? object.customMetadata?.fileName, ...JSON.parse(metadata?.labels ?? "[]")]
      .filter(Boolean).join(" ") || "none";
    const passages = sections.flatMap(({ text, location }) => text
      ? splitPassages(text, location ? DOCUMENT_PASSAGE_SIZE : PASSAGE_SIZE).map((piece) => ({ text: piece, location }))
      : []);
    for (let position = job.next_position; position < passages.length; position += BATCH_SIZE) {
      const batch = passages.slice(position, position + BATCH_SIZE);
      const vectors = await embedText(env, batch.map(({ text, location }) => {
        const sectionTitle = location?.sheetName ? title + " / " + location.sheetName : title;
        return "title: " + sectionTitle + " | text: " + text;
      }));
      const matches = batch.map((passage, index) => ({ ...passage, embedding: vectors[index], modality: "text" }));
      if (!await storeBatch(db, id, token, position, matches)) return;
    }
    await finishJob(db, id, token, passages.length ? "indexed" : "skipped");
  } catch (error) {
    await finishJob(db, id, token, "failed", error instanceof RequestError ? error.message : "資料の内容を索引化できませんでした。");
    if (error instanceof RequestError) console.warn(error.message);
  }
}

// 同じ処理の所有権が残っている場合だけ、断片と進捗を一緒に保存する。
async function storeBatch(db, id, token, offset, passages) {
  const insert = db.prepare(`
    INSERT INTO semantic_passages (
      original_id, position, excerpt, embedding, modality, document_location, search_text, media_kind
    )
    SELECT ?, ?, ?, ?, ?, ?, ?, ?
    WHERE EXISTS (SELECT 1 FROM semantic_index WHERE original_id = ? AND run_token = ?)
    ON CONFLICT (original_id, position) DO UPDATE SET
      excerpt = excluded.excerpt, embedding = excluded.embedding, modality = excluded.modality,
      start_seconds = NULL, end_seconds = NULL,
      document_location = excluded.document_location, search_text = excluded.search_text, media_kind = excluded.media_kind,
      vector_id = NULL, vector_synced = 0
  `);
  const statements = passages.map(({ text, embedding, modality, location, mediaKind = null }, index) => insert.bind(
    id, offset + index, location ? text : Array.from(text).slice(0, 240).join(""), JSON.stringify(embedding),
    modality, location ? JSON.stringify(location) : null, mediaKind ? null : text, mediaKind, id, token,
  ));
  statements.push(db.prepare(`
    UPDATE semantic_index SET next_position = ?, updated_at = ?
    WHERE original_id = ? AND run_token = ?
  `).bind(offset + passages.length, Date.now(), id, token));
  const results = await db.batch(statements);
  return results.at(-1).meta.changes > 0;
}

// 原本に記録された形式から画像のデータURIに使うMIMEを選ぶ。
function imageMimeType(object) {
  if (object.size > 8 * 1024 ** 2) return null;
  const { fileName = "", mimeType = "" } = object.customMetadata ?? {};
  if (mimeType === "application/octet-stream") {
    return IMAGE_MIME_TYPES.get(/\.([^.]+)$/.exec(fileName.toLowerCase())?.[1]);
  }
  if (mimeType === "image/png" || mimeType === "image/jpeg" || mimeType === "image/webp") return mimeType;
}

// 取得済みの断片は残し、次に索引化する位置を保持する。
async function finishJob(db, id, token, state, error = null) {
  const update = db.prepare(`
    UPDATE semantic_index SET state = ?, updated_at = ?, run_token = NULL, error = ?
    WHERE original_id = ? AND run_token = ?
  `).bind(state, Date.now(), error, id, token);
  if (state === "failed") return update.run();
  return db.batch([
    db.prepare(`
      DELETE FROM semantic_passages WHERE original_id = ? AND position >= (
        SELECT next_position FROM semantic_index WHERE original_id = ? AND run_token = ?
      )
    `).bind(id, id, token), update,
  ]);
}

// 文字を壊さず、短いテキスト断片を作る。
function splitPassages(text, passageSize) {
  const passages = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + passageSize, text.length);
    if (isLowSurrogate(text.charCodeAt(end))) end -= 1;
    const piece = text.slice(start, end).trim();
    if (piece) passages.push(piece);
    if (end === text.length) break;
    start = end - PASSAGE_OVERLAP;
    if (isLowSurrogate(text.charCodeAt(start))) start -= 1;
  }
  return passages;
}

// 分割位置に下位サロゲートが来たときは境界を一文字戻す。
function isLowSurrogate(value) {
  return value >= 0xdc00 && value <= 0xdfff;
}

// 検索候補とインフォメーションで同じ検索語ベクトルを使う。
export async function embedSearchQuery(env, query) {
  const [searchVector] = await embedText(env, ["task: search result | query: " + query]);
  return searchVector;
}

// 意味索引が完了した原本を、各原本で最も近い断片の類似度順に返す。
export async function findSemanticOriginals(env, searchVector) {
  if (vectorSearchEnabled(env)) return findVectorOriginals(env, searchVector, MIN_SIMILARITY, RESULT_LIMIT);
  const best = await scoreSemanticPassages(env, searchVector);
  return [...best.values()]
    .sort((first, second) => second.score - first.score || first.id.localeCompare(second.id))
    .slice(0, RESULT_LIMIT);
}

// 表示対象を指定したときは、しきい値未満も含めて各原本の最大類似度を求める。
export async function scoreSemanticPassages(env, searchVector, ids) {
  const target = ids ? [JSON.stringify(ids)] : [];
  const best = new Map();
  let lastId = "";
  let lastPosition = -1;
  const page = env.DB.prepare(`
    SELECT passage.original_id AS id, passage.position, passage.excerpt, passage.embedding,
      coalesce(passage.media_kind, passage.modality) AS kind, passage.document_location
    FROM semantic_passages AS passage
    JOIN semantic_index AS state ON state.original_id = passage.original_id
    WHERE state.state = 'indexed' AND passage.start_seconds IS NULL AND ${searchableOriginal("passage.original_id")}
      ${ids ? "AND passage.original_id IN (SELECT value FROM json_each(?))" : ""}
      AND (passage.original_id, passage.position) > (?, ?)
    ORDER BY passage.original_id, passage.position
    LIMIT ?
  `);
  while (true) {
    const { results } = await page.bind(...target, lastId, lastPosition, PAGE_SIZE).all();
    for (const { id, position, excerpt, embedding, kind, document_location } of results) {
      const score = cosine(searchVector, JSON.parse(embedding));
      if (score !== null && (ids || score >= MIN_SIMILARITY[kind]) && (!best.has(id) || score > best.get(id).score)) {
        const reference = document_location ? { location: JSON.parse(document_location) } : {};
        best.set(id, { id, excerpt, score, eligible: score >= MIN_SIMILARITY[kind], ...reference });
      }
      lastId = id;
      lastPosition = position;
    }
    if (results.length < PAGE_SIZE) break;
  }
  return best;
}

// 正規化済みのベクトル同士のコサイン類似度。
function cosine(first, second) {
  if (first.length !== second.length) return null;
  return first.reduce((sum, value, index) => sum + value * second[index], 0);
}
