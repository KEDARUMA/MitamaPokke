import { attachmentMedia } from "./attachment-types.js";
import { documentLink } from "./document-link.js";
import { signedOriginalLink } from "./originals.js";
import widgetPage from "./mcp-search-widget.html";
import buildVersion from "../dist/web/build-version.txt";

// 検索ツールとChatGPT内の表示を結び付けるMCPリソース。
export const SEARCH_UI = {
  uri: "ui://mitamapokke/search-results-" + buildVersion + ".html",
  name: "MitamaPokke search results",
  mimeType: "text/html;profile=mcp-app",
};

// 旧URIの呼び出しにも応じ、ウィジェットとスクリプトをビルド単位で配信する。
export function searchUiResource(env, url, uri) {
  if (uri !== SEARCH_UI.uri
    && (typeof uri !== "string" || !/^ui:\/\/mitamapokke\/search-results(?:-v\d+\.\d+\.\d+\+[a-f0-9]{12})?\.html$/.test(uri))) return;
  const origin = new URL(env.PUBLIC_BASE_URL || url).origin;
  const script = new URL("/files/mcp-preview/search.js", origin);
  script.searchParams.set("v", buildVersion);
  return {
    ...SEARCH_UI,
    uri,
    text: widgetPage.replace("WIDGET_SOURCE", script.href),
    _meta: {
      ui: { domain: origin, csp: { resourceDomains: [origin], connectDomains: [origin] } },
      "openai/widgetCSP": { redirect_domains: [origin] },
      "openai/ui": { availableDisplayModes: ["inline"] },
      "openai/widgetDescription": "Displays matching items as numbered cards. Open a note or file from its cover or title.",
    },
  };
}

// 回答本文にも使える番号とWebの直接リンクを、取得した資料に付ける。
export function numberedSearchResults(env, url, results) {
  const baseUrl = env.PUBLIC_BASE_URL || url;
  return results.map((result, index) => ({
    ...result,
    number: index + 1,
    title: result.title || result.keep?.title || result.sourceNote?.title || result.fileName,
    webUrl: documentLink(baseUrl, result.id),
    ...(result.parentNotes ? {
      parentNotes: result.parentNotes.map((note) => ({
        ...note, webUrl: documentLink(baseUrl, note.id),
      })),
    } : {}),
  }));
}

// ChatGPTの回答でもクリックできるよう、番号付きのMarkdownを返す。
export function searchResultText(results) {
  if (!results.length) return "一致する資料はありません。";
  return results.map(({ number, title, webUrl, excerpt, parentNotes }) => {
    const summary = excerpt ? "\n   " + markdownText(excerpt) : "";
    const parents = parentNotes?.length
      ? "\n   参照元メモ " + parentNotes.map((note) =>
        "[" + markdownText(note.name || note.fileName) + "](" + note.webUrl + ")").join("、")
      : "";
    return number + ". [" + markdownText(title) + "](" + webUrl + ")" + summary + parents;
  }).join("\n");
}

// 資料名と抜粋に含まれる文字がリンクの書式を壊さないようにする。
function markdownText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim()
    .replace(/[\\\x5b\x5d_*<>\x60~]/g, (character) => "\\" + character);
}

// 検索結果と添付の表示情報をまとめ、サムネイル用の署名URLはウィジェットに渡す。
export async function searchUiResults(env, url, results) {
  if (!results.length) return [];
  const ids = results.map(({ id }) => id);
  const placeholders = ids.map(() => "?").join(", ");
  const attachments = await env.DB.prepare(`
      SELECT relation.note_id AS noteId, relation.attachment_id AS id, relation.path,
        item.mime_type AS mimeType
      FROM note_attachments AS relation
      LEFT JOIN library_items AS item ON item.id = relation.attachment_id
      WHERE relation.note_id IN (${placeholders}) AND item.trashed_at IS NULL
      ORDER BY relation.path, relation.attachment_id
    `).bind(...ids).all();
  const files = new Map();
  for (const attachment of attachments.results) {
    if (!files.has(attachment.noteId)) files.set(attachment.noteId, []);
    files.get(attachment.noteId).push({ ...attachment, fileName: attachment.path.split("/").at(-1) });
  }
  return Promise.all(results.map(async (result) => {
    const attachments = await Promise.all((files.get(result.id) ?? []).map((file) => thumbnail(env, url, file)));
    const cover = result.thumbnail ? new URL(result.thumbnail) : undefined;
    if (cover && result.thumbnailKind === "video") cover.searchParams.set("preview", "1");
    return {
      name: result.title,
      excerpt: result.excerpt,
      mimeType: result.mimeType,
      noteFormat: result.noteFormat,
      labels: result.labels,
      updatedAt: result.updatedAt,
      id: result.id,
      thumbnail: cover?.href,
      thumbnailKind: result.thumbnailKind,
      thumbnailId: result.thumbnailId,
      thumbnailExpiresAt: result.thumbnailExpiresAt,
      startSeconds: result.startSeconds,
      endSeconds: result.endSeconds,
      matchType: result.matchType,
      location: result.location,
      href: result.webUrl,
      parentNotes: result.parentNotes?.map((note) => ({ title: note.name || note.fileName, href: note.webUrl })),
      attachments,
    };
  }));
}

// ブラウザーで描画できる形式だけにサムネイル用URLを用意する。
async function thumbnail(env, url, { id, fileName, mimeType, downloadUrl }) {
  const { kind } = attachmentMedia(fileName, mimeType);
  let preview;
  if (["image", "video", "pdf"].includes(kind)) {
    const link = new URL(downloadUrl ?? (await signedOriginalLink(env, url, id)).downloadUrl);
    if (kind !== "image") link.searchParams.set("preview", "1");
    if (kind === "pdf") link.searchParams.set("thumbnail", "1");
    preview = link.href;
  }
  return { fileName, kind, preview, href: documentLink(env.PUBLIC_BASE_URL || url, id) };
}
