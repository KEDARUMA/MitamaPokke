import { searchableOriginal } from "./library-store.js";
import { DIRECT_MEDIA_INDEX_VERSION, directMediaSql } from "./media-index.js";
import { RequestError } from "./originals.js";
import { SEARCH_CONTENT_VERSION, scheduleSemanticIndex } from "./semantic-index.js";
import { scheduleIndex } from "./text-index.js";
import { vectorSearchEnabled } from "./vector-index.js";
import { semanticEnabled } from "./workers-ai.js";

// 新しい音声・動画の索引だけ、以前の対象外の状態からも更新する。
const requiredVersion = `CASE WHEN ${directMediaSql("item")} THEN ${DIRECT_MEDIA_INDEX_VERSION} ELSE ${SEARCH_CONTENT_VERSION} END`;

// 未完了の添付を含め、D1の状態から画面・APIで共通の検索状態を返す。
export async function searchStatuses(env, id, includeAttachments = false) {
  const { results } = await env.DB.prepare(`
    WITH targets AS (
      SELECT ? AS id UNION SELECT attachment_id FROM note_attachments WHERE note_id = ? AND ?
    )
    SELECT target.id, coalesce(original.state, 'not_indexed') AS indexStatus,
      CASE WHEN ? AND semantic.state = 'indexed' AND EXISTS (
        SELECT 1 FROM semantic_passages WHERE original_id = target.id AND vector_synced = 0
      ) THEN 'processing' ELSE coalesce(semantic.state, 'not_indexed') END AS semanticStatus,
      semantic.content_version, semantic.error, ${requiredVersion} AS required_version
    FROM targets AS target
    LEFT JOIN library_items AS item ON item.id = target.id
    LEFT JOIN original_index AS original ON original.original_id = target.id
    LEFT JOIN semantic_index AS semantic ON semantic.original_id = target.id
  `).bind(id, id, Number(includeAttachments), Number(vectorSearchEnabled(env))).all();
  const enabled = semanticEnabled(env);
  const entries = results.map(({ id: target, indexStatus, semanticStatus, content_version, error, required_version }) => ({
    id: target, indexStatus,
    semanticStatus: !enabled ? "disabled" : (semanticStatus === "indexed"
      || (semanticStatus === "skipped" && required_version === DIRECT_MEDIA_INDEX_VERSION)) && content_version < required_version
      ? "not_indexed" : semanticStatus,
    ...(enabled && error ? { searchError: error } : {}),
  }));
  const { id: _, semanticStatus, ...own } = entries.find((entry) => entry.id === id);
  const states = entries.flatMap((entry) => [entry.indexStatus, entry.semanticStatus]);
  const searchStatus = states.includes("failed") ? "failed"
    : states.some((state) => state === "pending" || state === "processing") ? "indexing"
    : states.includes("not_indexed") ? "not_indexed"
    : entries.some((entry) => entry.semanticStatus !== "indexed") ? "limited" : "ready";
  const searchError = entries.find((entry) => entry.searchError)?.searchError;
  return {
    ...own,
    ...(semanticStatus === "disabled" ? {} : { semanticStatus }),
    ...(searchError ? { searchError } : {}),
    searchStatus,
  };
}

// どの登録経路からでも同じ索引処理に渡す。
export async function scheduleSearchIndex(env, context, object) {
  await Promise.all([scheduleIndex(env, context, object.key), scheduleSemanticIndex(env, context, object)]);
}

// 既存資料は明示的な操作で少数ずつ処理し、途中の失敗を返す。
export async function reindexExisting(env, after) {
  if (typeof after !== "string" || (after && !/^(?:[a-f0-9]{32}|[a-f0-9]{64})$/.test(after))) {
    throw new RequestError(400, "索引化の再開位置を確認してください。");
  }
  const enabled = Number(semanticEnabled(env));
  const { results } = await env.DB.prepare(`
    SELECT item.id FROM library_items AS item
    LEFT JOIN original_index AS original ON original.original_id = item.id
    LEFT JOIN semantic_index AS semantic ON semantic.original_id = item.id
    WHERE item.id > ? AND ${searchableOriginal("item.id")}
      AND (coalesce(original.state, 'not_indexed') NOT IN ('indexed', 'skipped')
        OR (? AND (coalesce(semantic.content_version, 0) < ${requiredVersion} OR semantic.state NOT IN ('indexed', 'skipped'))))
    ORDER BY item.id LIMIT 2
  `).bind(after, enabled).all();
  const items = await Promise.all(results.map(async ({ id }) => {
    const object = await env.ORIGINALS.head(id);
    if (!object) return { id, searchStatus: "failed", searchError: "原本が見つかりません。" };
    const tasks = [];
    await scheduleSearchIndex(env, { waitUntil(task) { tasks.push(task); } }, object);
    await Promise.all(tasks);
    return { id, ...await searchStatuses(env, id) };
  }));
  return { items, next: results.length < 2 ? null : results.at(-1).id };
}
