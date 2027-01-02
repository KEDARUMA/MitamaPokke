import { catalogStatement } from "./library-store.js";
import { attachmentMedia } from "./attachment-types.js";
import { parseNoteLabels } from "./note-labels.js";
import { readBounded, RequestError, signedOriginalLink } from "./originals.js";

// 並べ替えの列と式を固定し、入力から直接SQLに組み込まない。
const SORT_FIELDS = {
  updated: "document.updatedAt",
  created: "document.createdAt",
  name: "document.name COLLATE NOCASE",
  label: "(SELECT min(value COLLATE NOCASE) FROM json_each(document.labels)) COLLATE NOCASE",
  type: "document.mimeType COLLATE NOCASE",
  size: "document.size",
};
const PAGE_SIZE = 48;
// ファイル自身、または親メモの最初の画像・動画をサムネイルに使う。
const THUMBNAIL_IMAGES = "('image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/bmp')";
const THUMBNAIL_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp", "mp4", "m4v", "webm", "mov", "ogv"];

// MIMEが付かずに登録されたファイルは、ビューアーと同じ拡張子で判定する。
function thumbnailCandidate(table) {
  return `(${table}.mime_type IN ${THUMBNAIL_IMAGES} OR ${table}.mime_type LIKE 'video/%'
    OR (${table}.mime_type = 'application/octet-stream' AND (
      ${THUMBNAIL_EXTENSIONS.map((extension) => `lower(${table}.file_name) LIKE '%.${extension}'`).join(" OR ")}
    )))`;
}

const THUMBNAIL = `coalesce(
  CASE WHEN ${thumbnailCandidate("item")} THEN item.id END, (
  SELECT child.id FROM note_attachments AS relation
  JOIN library_items AS child ON child.id = relation.attachment_id
  WHERE relation.note_id = item.id AND ${thumbnailCandidate("child")}
  ORDER BY relation.path LIMIT 1
))`;

// カードの本文を取得するまで、索引にある冒頭を表示する。
const CARD_EXCERPT_FIELDS = `json_extract(keep.metadata, '$.title') AS keepTitle,
  (SELECT substr(text.body, 1, 240) FROM original_text AS text
   WHERE text.original_id = document.id AND text.position = 0) AS cardExcerpt`;
const CARD_KEEP_JOIN = `LEFT JOIN keep_notes AS keep ON keep.id = item.id AND NOT EXISTS (
  SELECT 1 FROM note_edits WHERE original_id = item.id
)`;

// Keepが索引用に付けたタイトルとラベル・添付情報をカード本文から除く。
function noteCardExcerpt(excerpt, keepTitle) {
  if (!keepTitle || !excerpt) return excerpt;
  const body = excerpt.startsWith(keepTitle + "\n\n") ? excerpt.slice(keepTitle.length + 2) : excerpt;
  return body.split(/\n\n(?:ラベル|添付): /, 1)[0];
}

// 動画の署名付きURLは、サムネイルの遅延読み込み時に更新できるようにする。
async function thumbnailFields(env, url, thumbnailId, thumbnailName, thumbnailMime) {
  if (!thumbnailId) return {};
  const { downloadUrl, expiresAt } = await signedOriginalLink(env, url, thumbnailId);
  const { kind } = attachmentMedia(thumbnailName, thumbnailMime);
  return { thumbnail: downloadUrl, thumbnailKind: kind, thumbnailId, thumbnailExpiresAt: expiresAt };
}

// 以前からあるR2の原本を一覧に追加する。移行位置はD1に残す。
export async function syncLibrary(env) {
  const state = await env.DB.prepare("SELECT cursor, complete FROM library_sync WHERE singleton = 1").first();
  if (state.complete) return { complete: true };
  const page = await env.ORIGINALS.list({
    limit: 64, cursor: state.cursor ?? undefined, include: ["customMetadata"],
  });
  // 添付用の原本は既存の一覧情報だけを更新し、未確定の添付を新規登録しない。
  const originals = page.objects.filter(({ key, customMetadata }) =>
    /^(?:[a-f0-9]{32}|[a-f0-9]{64})$/.test(key) && customMetadata?.fileName && customMetadata?.mimeType);
  const markAttachment = env.DB.prepare("UPDATE library_items SET attachment_only = 1 WHERE id = ? AND attachment_only = 0");
  await env.DB.batch([
    ...originals.map((object) => object.customMetadata.noteAttachment === "staged"
      ? markAttachment.bind(object.key) : catalogStatement(env.DB, object)),
    env.DB.prepare(`
      UPDATE library_sync SET cursor = ?, complete = ?
      WHERE singleton = 1 AND complete = 0 AND cursor IS ?
    `).bind(page.truncated ? page.cursor : null, Number(!page.truncated), state.cursor),
  ]);
  return { complete: !page.truncated };
}

// ゴミ箱または通常の一覧を、指定順で一ページずつ返す。
export async function listLibrary(env, params, url) {
  const sort = params.get("sort") ?? "updated";
  const direction = params.get("direction") ?? "desc";
  const offset = Number(params.get("offset") ?? "0");
  const trash = params.get("view") === "trash";
  const filter = params.get("label") || null;
  const includeDescendants = params.get("includeDescendants") === "1";
  if (!Object.hasOwn(SORT_FIELDS, sort) || !["asc", "desc"].includes(direction)
      || !Number.isSafeInteger(offset) || offset < 0 || (filter && filter.length > 100)) {
    throw new RequestError(400, "一覧の並べ替えや絞り込みの条件を確認してください。");
  }
  const labelOrder = sort === "label" ? "(json_array_length(document.labels) = 0) ASC, " : "";
  const pinOrder = trash ? "" : "item.pinned_at DESC, ";
  const [items, labels] = await env.DB.batch([
    env.DB.prepare(`
      SELECT document.*, thumb.id AS thumbnailId, thumb.file_name AS thumbnailName, thumb.mime_type AS thumbnailMime,
        EXISTS (SELECT 1 FROM note_attachments AS relation WHERE relation.note_id = document.id) AS hasAttachments,
        ${CARD_EXCERPT_FIELDS}
      FROM current_library_documents AS document
      JOIN library_items AS item ON item.id = document.id
      LEFT JOIN library_items AS thumb ON thumb.id = ${THUMBNAIL}
      ${CARD_KEEP_JOIN}
      WHERE (document.trashedAt IS NOT NULL) = ?1
        AND (?2 IS NULL OR EXISTS (
          SELECT 1 FROM json_each(document.labels) WHERE value = ?2 OR (
            ?3 AND substr(value, 1, length(?2) + 1) = (?2 || '/')
            AND instr(value, '//') = 0 AND substr(value, -1) <> '/'
          )
        ))
      ORDER BY ${pinOrder}${labelOrder}${SORT_FIELDS[sort]} ${direction.toUpperCase()}, document.id
      LIMIT ?4 OFFSET ?5
    `).bind(Number(trash), filter, Number(includeDescendants), PAGE_SIZE + 1, offset),
    env.DB.prepare(`
      SELECT DISTINCT label.value AS name
      FROM library_documents AS document, json_each(document.labels) AS label
      WHERE document.trashedAt IS NULL AND label.type = 'text' AND label.value <> ''
      ORDER BY label.value COLLATE NOCASE, label.value
    `),
  ]);
  return {
    items: await Promise.all(items.results.slice(0, PAGE_SIZE).map(async ({ thumbnailId, thumbnailName, thumbnailMime, keepTitle, cardExcerpt, ...item }) => {
      return { ...item, excerpt: noteCardExcerpt(cardExcerpt, keepTitle), labels: JSON.parse(item.labels),
        ...await thumbnailFields(env, url, thumbnailId, thumbnailName, thumbnailMime) };
    })),
    labels: labels.results.map(({ name }) => name),
    nextOffset: items.results.length > PAGE_SIZE ? offset + PAGE_SIZE : null,
  };
}

// 検索結果を一覧と同じ項目で表示し、添付には個別ファイルの情報を使う。
export async function describeLibraryMatches(env, url, matches) {
  if (!matches.length) return matches;
  const placeholders = matches.map(() => "?").join(", ");
  const { results } = await env.DB.prepare(`
    SELECT item.id, document.id IS NOT NULL AS manageable,
      coalesce(document.name, item.file_name) AS name,
      coalesce(document.createdAt, item.uploaded_at) AS createdAt,
      coalesce(document.updatedAt, item.uploaded_at) AS updatedAt,
      coalesce(document.labels, '[]') AS labels, coalesce(document.size, item.size) AS size,
      coalesce(document.mimeType, item.mime_type) AS mimeType,
      EXISTS (SELECT 1 FROM note_attachments AS relation WHERE relation.note_id = item.id) AS hasAttachments,
      ${CARD_EXCERPT_FIELDS},
      thumb.id AS thumbnailId, thumb.file_name AS thumbnailName, thumb.mime_type AS thumbnailMime
    FROM library_items AS item LEFT JOIN current_library_documents AS document ON document.id = item.id
    LEFT JOIN library_items AS thumb ON thumb.id = ${THUMBNAIL}
    ${CARD_KEEP_JOIN}
    WHERE item.id IN (${placeholders})
  `).bind(...matches.map(({ id }) => id)).all();
  const metadata = new Map(await Promise.all(results.map(async ({ thumbnailId, thumbnailName, thumbnailMime, keepTitle, cardExcerpt, ...row }) => [row.id, {
    ...row, cardExcerpt: noteCardExcerpt(cardExcerpt, keepTitle), labels: JSON.parse(row.labels),
    ...await thumbnailFields(env, url, thumbnailId, thumbnailName, thumbnailMime),
  }])));
  return matches.map((match) => ({ ...match, ...metadata.get(match.id) }));
}

// 直接リンクからも、一覧と同じ編集可否とゴミ箱状態を使う。
export async function linkedLibraryItem(env, id) {
  const item = await env.DB.prepare(`
    SELECT document.id IS NOT NULL AS manageable, item.trashed_at AS trashedAt,
      document.name, document.mimeType, coalesce(document.labels, '[]') AS labels
    FROM library_items AS item
    LEFT JOIN current_library_documents AS document ON document.id = item.id
    WHERE item.id = ?
  `).bind(id).first();
  return item ? { ...item, labels: JSON.parse(item.labels) } : { manageable: 0, labels: [] };
}

// 同じゴミ箱操作を繰り返しても、最初に移した時刻を保つ。
export async function setLibraryTrash(env, id, trashed) {
  const row = await env.DB.prepare(`
    UPDATE library_items
    SET trashed_at = CASE WHEN ? THEN coalesce(trashed_at, ?) END
    WHERE id = ? AND id IN (SELECT id FROM library_documents)
    RETURNING trashed_at AS trashedAt
  `).bind(trashed ? 1 : 0, Date.now(), id).first();
  if (!row) throw new RequestError(404, "資料が見つかりません。");
  return row.trashedAt;
}

// ピン留め、ラベル、ゴミ箱の状態は独立して更新する。
export async function updateLibraryItem(request, env, id) {
  let changes;
  const body = await readBounded(request.body, 16 * 1024);
  try {
    changes = JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new RequestError(400, "変更内容を読み取れませんでした。");
  }
  if (Object.hasOwn(changes ?? {}, "pinned")) {
    if (typeof changes.pinned !== "boolean" || Object.keys(changes).length !== 1) {
      throw new RequestError(400, "ピン留めの変更を一件ずつ指定してください。");
    }
    const row = await env.DB.prepare(`
      UPDATE library_items
      SET pinned_at = CASE WHEN ? THEN coalesce(pinned_at, ?) END
      WHERE id = ? AND trashed_at IS NULL AND id IN (
        SELECT id FROM current_library_documents WHERE mimeType IN ('text/plain', 'text/markdown', 'text/html')
      )
      RETURNING pinned_at AS pinnedAt
    `).bind(Number(changes.pinned), Date.now(), id).first();
    if (!row) throw new RequestError(404, "ピン留めできるメモが見つかりません。");
    return { id, metadataChanged: false, pinnedAt: row.pinnedAt };
  }
  if (typeof changes?.trashed === "boolean" && changes.label === undefined) {
    await setLibraryTrash(env, id, changes.trashed);
    return { id, metadataChanged: false };
  }
  if (typeof changes?.labels === "string" && changes.label === undefined && changes.add === undefined
      && changes.trashed === undefined) {
    let labels;
    try {
      labels = parseNoteLabels(changes.labels);
    } catch (error) {
      throw new RequestError(400, error.message);
    }
    const saved = await env.DB.prepare(
      "UPDATE library_items SET labels_override = ? WHERE id = ? AND trashed_at IS NULL",
    ).bind(JSON.stringify(labels), id).run();
    if (!saved.meta.changes) throw new RequestError(404, "資料が見つかりません。");
    return { id, metadataChanged: true, labels };
  }
  const visible = "WHERE id = ? AND id IN (SELECT id FROM library_documents)";
  let statement;
  if (typeof changes?.label === "string" && typeof changes.add === "boolean" && changes.trashed === undefined) {
    const label = changes.label.trim().normalize("NFC");
    if (!label || label.length > 100) throw new RequestError(400, "ラベルは1〜100文字で指定してください。");
    const labels = "(SELECT labels FROM library_documents WHERE id = library_items.id)";
    const change = changes.add
      ? `CASE WHEN EXISTS (SELECT 1 FROM json_each(${labels}) WHERE value = ?1) THEN ${labels}
         ELSE json_insert(${labels}, '$[#]', ?1) END`
      : `(SELECT coalesce(json_group_array(value), '[]') FROM json_each(${labels}) WHERE value <> ?1)`;
    statement = env.DB.prepare(`UPDATE library_items SET labels_override = ${change} ${visible}`).bind(label, id);
  } else {
    throw new RequestError(400, "ラベル、またはゴミ箱の変更を一件ずつ指定してください。");
  }
  if (!(await statement.run()).meta.changes) throw new RequestError(404, "資料が見つかりません。");
  return { id, metadataChanged: true };
}
