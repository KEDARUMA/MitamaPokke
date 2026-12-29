import { searchableOriginal } from "./library-store.js";

// 1回のトリガーで同期する件数と、同時実行を避ける有効期限。
const SYNC_BATCH_SIZE = 64;
const SYNC_LEASE_MS = 20 * 60 * 1000;

// スコアの精度を維持できるVectorizeの取得上限と、検索フィルターのサイズ上限。
const CANDIDATE_LIMIT = 50;
const MAX_CANDIDATE_QUERIES = 4;
const FILTER_SIZE_LIMIT = 2048;

// 初回データ移行中もVectorizeに書き込めるよう、読み取りの切り替えを独立させる。
export function vectorSearchEnabled(env) {
  return Boolean(env.VECTORIZE) && env.VECTORIZE_READS !== "0";
}

// Cronが重なっても、ベクトルの書き込みと削除は1つの実行に任せる。
export async function syncVectorIndex(env) {
  if (!env.VECTORIZE) return;
  const now = Date.now();
  const token = crypto.randomUUID();
  const lease = await env.DB.prepare(`
    INSERT INTO vector_sync_lease VALUES (1, ?, ?)
    ON CONFLICT (id) DO UPDATE SET token = excluded.token, expires_at = excluded.expires_at
    WHERE vector_sync_lease.expires_at <= ?
  `).bind(token, now + SYNC_LEASE_MS, now).run();
  if (!lease.meta.changes) return;

  try {
    await deleteObsoleteVectors(env);
    await uploadPendingVectors(env);
  } finally {
    await env.DB.prepare("DELETE FROM vector_sync_lease WHERE id = 1 AND token = ?").bind(token).run();
  }
}

// 削除が受理された行だけを予約から外し、失敗時は次回も同じIDを送る。
async function deleteObsoleteVectors(env) {
  const { results } = await env.DB.prepare("SELECT id FROM vector_deletions ORDER BY id LIMIT ?")
    .bind(SYNC_BATCH_SIZE).all();
  if (!results.length) return;
  const ids = results.map(({ id }) => id);
  await env.VECTORIZE.deleteByIds(ids);
  await env.DB.prepare("DELETE FROM vector_deletions WHERE id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(ids)).run();
}

// D1に保存済みのベクトルを再利用し、編集後の新しい断片に古い同期結果を付けない。
async function uploadPendingVectors(env) {
  const { results } = await env.DB.prepare(`
    UPDATE semantic_passages SET vector_id = coalesce(vector_id, lower(hex(randomblob(16))))
    WHERE (original_id, position) IN (
      SELECT passage.original_id, passage.position FROM semantic_passages AS passage
      JOIN semantic_index AS state ON state.original_id = passage.original_id
      WHERE passage.vector_synced = 0 AND state.state = 'indexed'
      ORDER BY passage.original_id, passage.position LIMIT ?
    )
    RETURNING original_id, vector_id, embedding, modality, start_seconds
  `).bind(SYNC_BATCH_SIZE).all();
  if (!results.length) return;
  await env.VECTORIZE.upsert(results.map(({ original_id, vector_id, embedding, modality, start_seconds }) => ({
    id: vector_id,
    values: JSON.parse(embedding),
    namespace: start_seconds === null ? modality : modality === "text" ? "speech" : "scene",
    metadata: { original_id },
  })));
  await env.DB.prepare(`
    UPDATE semantic_passages SET vector_synced = 1 WHERE vector_id IN (SELECT value FROM json_each(?))
  `).bind(JSON.stringify(results.map(({ vector_id }) => vector_id))).run();
}

// 種別ごとの類似度の下限を適用し、各資料の最も近い断片を返す。
export async function findVectorOriginals(env, vector, thresholds, limit) {
  const groups = await Promise.all(Object.entries(thresholds).map(([kind, threshold]) => (
    findVectorMatches(env, vector, kind, threshold, limit)
  )));
  const best = new Map();
  for (const matches of groups) {
    for (const match of matches) {
      if (!best.has(match.id) || match.score > best.get(match.id).score) best.set(match.id, match);
    }
  }
  return [...best.values()].sort((first, second) => second.score - first.score || first.id.localeCompare(second.id))
    .slice(0, limit);
}

// 同じ資料の断片が候補を占める場合は、その資料を除いて次の候補を取得する。
async function findVectorMatches(env, vector, namespace, threshold, limit) {
  const best = new Map();
  const excluded = new Set();
  for (let attempt = 0; attempt < MAX_CANDIDATE_QUERIES && best.size < limit; attempt += 1) {
    const filter = excluded.size ? { original_id: { $nin: [...excluded] } } : undefined;
    const { matches } = await env.VECTORIZE.query(vector, {
      namespace, topK: CANDIDATE_LIMIT, returnValues: true, returnMetadata: "indexed", ...(filter && { filter }),
    });
    const candidates = matches.filter(({ score }) => score >= threshold);
    if (!candidates.length) break;

    const passages = await readVectorPassages(env.DB, candidates.map(({ id }) => id));
    for (const { id, score } of candidates) {
      const passage = passages.get(id);
      if (!passage || (best.get(passage.id)?.score ?? -Infinity) >= score) continue;
      const { id: originalId, excerpt, startSeconds, endSeconds, document_location } = passage;
      const timing = startSeconds === null ? {} : { startSeconds, endSeconds, matchType: namespace };
      const reference = document_location ? { location: JSON.parse(document_location) } : {};
      best.set(originalId, { id: originalId, excerpt, score, ...timing, ...reference });
    }
    if (candidates.length < CANDIDATE_LIMIT || best.size >= limit) break;

    const previousSize = excluded.size;
    for (const { metadata } of candidates) {
      const id = metadata?.original_id;
      if (typeof id !== "string" || excluded.has(id)) continue;
      if (JSON.stringify({ original_id: { $nin: [...excluded, id] } }).length >= FILTER_SIZE_LIMIT) break;
      excluded.add(id);
    }
    if (excluded.size === previousSize) break;
  }
  return best.values();
}

// 公開可能な最新版だけをD1から取得し、索引の反映待ちで残った候補を弾く。
async function readVectorPassages(db, ids) {
  const { results } = await db.prepare(`
    SELECT passage.vector_id, passage.original_id AS id, passage.excerpt,
      passage.start_seconds AS startSeconds, passage.end_seconds AS endSeconds, passage.document_location
    FROM semantic_passages AS passage
    JOIN semantic_index AS state ON state.original_id = passage.original_id
    WHERE passage.vector_id IS NOT NULL AND passage.vector_id IN (SELECT value FROM json_each(?))
      AND state.state = 'indexed' AND ${searchableOriginal("passage.original_id")}
  `).bind(JSON.stringify(ids)).all();
  return new Map(results.map(({ vector_id, ...passage }) => [vector_id, passage]));
}
