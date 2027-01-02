import {
  RequestError, describeOriginal, downloadOriginal, fetchAttachment,
  originalId, readBounded, readOriginal, saveOriginal,
} from "./originals.js";
import { checkAccessRequest, usesCloudflareAccess } from "./access-auth.js";
import { checkOwnerLoginRequest, usesOwnerLogin, usesStandaloneOwnerLogin, withStandaloneOwnerKeys } from "./owner-login.js";
import { webOAuthIcons } from "./web-oauth-icons.js";
import { findIndexedText, findPartialMatchIds, validateSearchQuery } from "./text-index.js";
import { consumeMediaIndexQueue, embedSearchQuery, findSemanticOriginals, scoreSemanticPassages } from "./semantic-index.js";
import { reindexExisting, scheduleSearchIndex, searchStatuses } from "./search-index.js";
import { semanticEnabled } from "./workers-ai.js";
import { consumeImportQueue, handleNoteImport, recoverBackgroundImports } from "./note-import.js";
import { importReference } from "./imported-notes.js";
import { parentNotes } from "./note-attachments.js";
import { loadWebNote, loadWebNoteCardPreview, originalFormat, saveMcpNote, saveNoteEdit, saveWebNote } from "./web-notes.js";
import { describeLibraryMatches, linkedLibraryItem, listLibrary, setLibraryTrash, syncLibrary, updateLibraryItem } from "./library.js";
import { emptyLibraryTrash } from "./library-purge.js";
import { DOCUMENT_ID, documentLink } from "./document-link.js";
import { numberedSearchResults, searchResultText, SEARCH_UI, searchUiResource, searchUiResults } from "./mcp-search-ui.js";
import { catalogStatement, originalPurgePending } from "./library-store.js";
import { abortWebUpload, finishWebUpload, startWebUpload, webUploadLimit, writeWebUploadPart } from "./web-uploads.js";
import { saveSharedItem, saveSharedNote, saveShortcutNote } from "./shared-registration.js";
import { expireShareDrafts, handleShareComposer, shareComposerPage, shareComposerPath } from "./share-composer.js";
import { localeFromCookie, supportedLocale } from "./locale.js";
import { translateError } from "./web/messages.js";
import { syncVectorIndex } from "./vector-index.js";
import previewPage from "./local-preview.html";
import appIcon192 from "../assets/app-icons/icon-192.png";
import appIcon512 from "../assets/app-icons/icon-512.png";
import keepIcon from "../assets/import-icons/google-keep.png";
import evernoteIcon from "../assets/import-icons/evernote.png";
import notionIcon from "../assets/import-icons/notion.png";
import appleNotesIcon from "../assets/import-icons/apple-notes.png";
import oneNoteIcon from "../assets/import-icons/onenote.png";
import webScript from "../dist/web/app.js.txt";
import webStyles from "../dist/web/app.css.txt";
import pdfWorker from "../dist/web/pdf-worker.js.txt";
import pdfAssetData from "../dist/web/pdf-assets.json.txt";
import shareWorker from "../dist/web/share-worker.js.txt";
import searchWidgetScript from "../dist/web/mcp-search.js.txt";
import buildVersion from "../dist/web/build-version.txt";

// ホーム画面に追加するときのアプリ名、表示形式、アイコンを配信する。
const webAppManifest = {
  id: "/",
  name: "MITAMA POKKE",
  short_name: "MITAMA POKKE",
  start_url: "/",
  scope: "/",
  display: "standalone",
  background_color: "#fffefa",
  theme_color: "#fffefa",
  icons: [
    { src: "/app-icons/icon-192.png", sizes: "192x192", type: "image/png" },
    { src: "/app-icons/icon-512.png", sizes: "512x512", type: "image/png" },
  ],
};

// インストール済みのWebアプリに渡されたデータを、アプリ内の共有処理へ渡す。
const webAppShareTarget = {
  action: "/share-target",
  method: "POST",
  enctype: "multipart/form-data",
  params: {
    title: "title", text: "text", url: "url",
    files: [{ name: "files", accept: ["*/*"] }],
  },
};

// ブラウザがホーム画面への登録時に取得するファイルを定義する。
const webAppAssets = {
  "/app-icons/icon-192.png": [appIcon192, "image/png"],
  "/app-icons/icon-512.png": [appIcon512, "image/png"],
  "/import-icons/google-keep.png": [keepIcon, "image/png"],
  "/import-icons/evernote.png": [evernoteIcon, "image/png"],
  "/import-icons/notion.png": [notionIcon, "image/png"],
  "/import-icons/apple-notes.png": [appleNotesIcon, "image/png"],
  "/import-icons/onenote.png": [oneNoteIcon, "image/png"],
};

// PDFの描画用データは、ビルドで同梱したファイルだけを返す。
const pdfAssets = JSON.parse(pdfAssetData);
function servePdfAsset(name, crossOrigin = false) {
  const headers = { "cache-control": "no-cache", "x-content-type-options": "nosniff" };
  if (crossOrigin) headers["access-control-allow-origin"] = "*";
  if (name === "worker") {
    headers["content-type"] = "text/javascript; charset=utf-8";
    headers["content-security-policy"] = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";
    return new Response(pdfWorker, { headers });
  }
  if (!Object.hasOwn(pdfAssets, name)) return new Response(null, { status: 404 });
  headers["content-type"] = name.endsWith(".wasm") ? "application/wasm"
    : name.endsWith(".js") ? "text/javascript; charset=utf-8" : "application/octet-stream";
  return new Response(Uint8Array.fromBase64(pdfAssets[name]), { headers });
}

// 添付の受け渡しに使用するSitesのMCPバージョン。
const MCP_VERSION = "2026-07-28";

// MCP 2026-07-28の一覧とリソース応答は、利用者間で共有せず毎回更新する。
const MCP_RESPONSE_CACHE = { ttlMs: 0, cacheScope: "private" };

// 複数の検索で集めた候補から、一度に表示する資料数の上限。
const MAX_RENDERED_SEARCH_RESULTS = 50;
// 検索一回の上限と、両方の画面で使う検索条件。
const SEARCH_RESULT_LIMIT = 10;
const SEARCH_MODES = ["text", "semantic", "hybrid"];
const SEARCH_PARAMETERS = {
  query: { type: "string", maxLength: 120 },
  mode: { type: "string", enum: SEARCH_MODES },
};

// Webと同じ本文サイズを、JSONでエスケープされた場合も受け付ける。
const MCP_REQUEST_BYTES = 1024 * 1024;

// ChatGPTのファイル引数に共通の形式。
const MCP_FILE_INPUT = {
  type: "object",
  properties: {
    download_url: { type: "string" },
    file_id: { type: "string" },
    mime_type: { type: "string" },
    file_name: { type: "string" },
  },
  required: ["download_url", "file_id"],
  additionalProperties: false,
};

// ChatGPTに公開するツールの定義。
const TOOLS = [
  {
    name: "register_attachment",
    title: "添付ファイルを登録する",
    description: "この会話でユーザーが添付したファイルの原本を保存し、参照リンクを返します。",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        file: MCP_FILE_INPUT,
      },
      required: ["file"],
      additionalProperties: false,
    },
    _meta: { "openai/fileParams": ["file"] },
  },
  {
    name: "register_note",
    title: "メモ本文を登録する",
    description: "指定の本文を新規メモとして保存します。ChatGPTの回答をコピーしたMarkdownが提示された場合は format に markdown を指定し、その全文を body に渡してください。見出し、表、番号、改行、画像URL、出典リンクを要約・補正・書き換えしないでください。本文中の images.openai.com の配信画像は登録時に取得します。それ以外の同梱画像は、本文で参照される原本ファイルを images に、対応する相対パスを image_paths に渡します。コピーした原文や必要な画像が得られない場合はユーザーに元データを求めてください。登録後はWebリンクを案内してください。",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", minLength: 1, maxLength: 120 },
        body: { type: "string", minLength: 1, maxLength: 128 * 1024 },
        format: { type: "string", enum: ["text", "markdown"], description: "指定したChatGPT回答は markdown、従来のテキストメモは text。" },
        images: { type: "array", maxItems: 12, items: MCP_FILE_INPUT },
        image_paths: {
          type: "array", maxItems: 12,
          items: { type: "string", minLength: 1, maxLength: 512 },
          description: "images と同じ順序で、本文の画像参照に使う相対パス。",
        },
      },
      required: ["title", "body"],
      additionalProperties: false,
    },
    _meta: { "openai/fileParams": ["images"] },
  },
  {
    name: "trash_note",
    title: "メモをゴミ箱へ移す",
    description: "ユーザーが削除を指定したメモ一件をゴミ箱へ移します。メモの原本IDを指定してください。タイトルだけ指定されたときは検索で対象を特定し、複数候補があればユーザーに確認してください。移動したメモはMITAMA POKKEのWeb版のゴミ箱から復元できます。",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", pattern: DOCUMENT_ID.source } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "get_original",
    title: "原本の参照リンクを発行する",
    description: "登録済み原本の新しい期限付きリンクと、現在の索引処理状態を返します。",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", pattern: DOCUMENT_ID.source } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "search_originals",
    title: "登録済みの資料を検索する",
    description: "ユーザーが入力した検索語を query にそのまま渡してください。検索方式の指定がなければ mode を省略します。複数の検索語が明示された場合は、先頭を query に、残りを additional_searches に入れて一度だけ呼び出してください。Webと同じ検索結果を全件ウィジェットに表示します。回答に資料を引用する場合は、返された番号とWebリンクを使ってください。",
    annotations: { readOnlyHint: true, openWorldHint: true },
    _meta: { ui: { resourceUri: SEARCH_UI.uri } },
    inputSchema: {
      type: "object",
      properties: {
        ...SEARCH_PARAMETERS,
        additional_searches: {
          type: "array", maxItems: MAX_RENDERED_SEARCH_RESULTS - 1,
          items: { type: "object", properties: SEARCH_PARAMETERS, required: ["query"], additionalProperties: false },
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
];

// 受け取ったベアラートークンを一定時間で比較する。
function matchesBearer(request, token) {
  if (!token || token.length < 32) return false;
  const encoder = new TextEncoder();
  const provided = encoder.encode(request.headers.get("authorization") ?? "");
  const expected = encoder.encode("Bearer " + token);
  return provided.length === expected.length && crypto.subtle.timingSafeEqual(provided, expected);
}

// MCPと既存のHTTPクライアントは従来のトークンを使う。
function authorizedApi(request, env) {
  return matchesBearer(request, env.POC_API_TOKEN);
}

// ローカルHTTPでログインを省略するオリジンを起動時の指定に限定する。
function localHttpPreviewEnabled(env, url) {
  if (url.protocol !== "http:" || !env.LOCAL_WEB_HTTP_PREVIEW_ORIGIN) return false;
  const origins = env.LOCAL_WEB_HTTP_PREVIEW_ORIGIN.split(",");
  return origins.includes(url.origin) || (
    origins.includes("http://192.168.0.*:8787") && url.port === "8787"
    && /^192\.168\.0\.\d{1,3}$/.test(url.hostname)
  );
}

// ローカルプレビューはループバックと指定済みのLAN用オリジンに限る。
function localPreviewEnabled(env, url) {
  if (localHttpPreviewEnabled(env, url)) return true;
  return !env.LOCAL_WEB_HTTP_ORIGIN && !env.LOCAL_WEB_HTTP_PREVIEW_ORIGIN && env.LOCAL_WEB_PREVIEW === "1" && (
    (url.hostname === "127.0.0.1" && (url.protocol === "http:" || url.protocol === "https:"))
    || (url.protocol === "https:" && url.origin === env.LOCAL_WEB_PREVIEW_ORIGIN)
  );
}

// LAN向けHTTPは指定されたオリジンとMacのループバックでトークン認証を使う。
function webUiEnabled(env, url) {
  const localHttp = env.LOCAL_WEB_HTTP_ORIGIN && url.protocol === "http:"
    && (env.LOCAL_WEB_HTTP_ORIGIN.split(",").includes(url.origin) || url.hostname === "127.0.0.1");
  return (env.WEB_UI_TOKEN?.length ?? 0) >= 32
    && (url.protocol === "https:" || localPreviewEnabled(env, url) || localHttp);
}

// Web向けのトークンはHTTP APIに限り、従来のMCP認証から分離する。
function authorizedHttpApi(request, env, url) {
  if (authorizedApi(request, env)) return true;
  if (webUiEnabled(env, url) && matchesBearer(request, env.WEB_UI_TOKEN)) return true;
  // HTTPでは Fetch Metadata が省略されるため、別オリジンからのフォーム送信に付けられないヘッダーを使う。
  if (localHttpPreviewEnabled(env, url)) return request.headers.get("x-mitamapokke-local-preview") === "1";
  const fetchMode = request.headers.get("sec-fetch-mode");
  return localPreviewEnabled(env, url)
    && request.headers.get("sec-fetch-site") === "same-origin"
    && (fetchMode === "same-origin"
      || (fetchMode === "cors" && request.headers.get("x-mitamapokke-local-preview") === "1"))
    && (request.method === "GET" || request.headers.get("origin") === url.origin);
}

// 画面に認証情報を埋め込まず、外部ページからの埋め込みも拒否する。
function serveWebUi(env, url, requireToken, accessMode = false, locale = "en") {
  const nonce = crypto.randomUUID();
  // LANのログイン省略に対応したスクリプトを別URLで読み込む。
  const scriptUrl = localHttpPreviewEnabled(env, url) ? "/ui.js?local-preview=1" : "/ui.js";
  const html = previewPage.replace("WEB_UI_LOCALE", locale).replace("LOCAL_SCRIPT_NONCE", nonce)
    .replace("WEB_UI_SCRIPT_URL", scriptUrl)
    .replace("LOCAL_SEMANTIC_ENABLED", String(semanticEnabled(env)))
    .replace("WEB_UI_UPLOAD_LIMIT", String(webUploadLimit(env) ?? ""))
    .replace("WEB_UI_REQUIRE_TOKEN", String(requireToken))
    .replace("WEB_UI_ACCESS_AUTH", String(accessMode))
    .replace("WEB_UI_STANDALONE_OWNER", String(usesStandaloneOwnerLogin(env)))
    .replace("WEB_UI_API_PREFIX", usesOwnerLogin(env) ? "/web" : "")
    .replace("WEB_UI_CONTENT_VISIBILITY", requireToken ? " hidden" : "");
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": accessMode ? "same-origin" : "no-referrer",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'nonce-"
        + nonce + "'; img-src 'self' blob:; manifest-src 'self'; media-src 'self' blob:; font-src data:; worker-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    },
  });
}

// 所有者限定のSitesでは基盤が検証した利用者IDをMCPに限り使用する。
function authorizedMcp(request, env) {
  if (env.SITES_OWNER_ONLY === "1") {
    return Boolean(request.headers.get("oai-authenticated-user-id"));
  }
  return authorizedApi(request, env);
}

// 原本の存在を確かめてメタデータを返す。
async function requireOriginal(env, id) {
  if (typeof id !== "string" || !DOCUMENT_ID.test(id)) {
    throw new RequestError(400, "正しい原本IDを指定してください。");
  }
  if (await originalPurgePending(env, id)) throw new RequestError(404, "原本が見つかりません。");
  const object = await env.ORIGINALS.head(id);
  if (!object) throw new RequestError(404, "原本が見つかりません。");
  return object;
}

// 原本の参照リンクと索引処理状態をまとめて返す。
async function describeRegistration(env, url, object, statuses) {
  return { ...await describeOriginal(env, url, object), ...statuses, ...await noteContext(env, url, object, true) };
}

// 取り込み元の情報と、添付から参照できるメモを同じAPIで返す。
async function noteContext(env, url, object, expanded) {
  const format = object.customMetadata?.noteFormat;
  const [imported, parents] = await Promise.all([
    importReference(env, url, object, expanded),
    parentNotes(env, url, object.key),
  ]);
  return { ...imported, ...parents, ...(format ? { noteFormat: format } : {}) };
}

// HTTPとMCPで同じ索引状態を返し、設定済みの意味索引も扱う。
async function originalIndexStatuses(env, object, context) {
  if (context) await scheduleSearchIndex(env, context, object);
  return searchStatuses(env, object.key, true);
}

// スマホから受け取ったデータを保存し、登録結果を返す。
async function registerSharedItem(request, env, context, iphone = false) {
  const object = await saveSharedItem(request, env, iphone);
  const statuses = await originalIndexStatuses(env, object, context);
  return Response.json({ id: object.key, ...statuses }, { status: 201, headers: { "cache-control": "no-store" } });
}

// 原本を保存した後で索引化を受け付ける。
async function acceptRegistration(env, context, url, object) {
  return describeRegistration(env, url, object, await originalIndexStatuses(env, object, context));
}

// ChatGPTの添付を取得し、同じ添付IDでの再試行を安全に処理する。
async function registerAttachment(env, context, url, file) {
  if (!file || typeof file.file_id !== "string" || !file.file_id.trim()
      || typeof file.download_url !== "string"
      || (file.file_name !== undefined && typeof file.file_name !== "string")
      || (file.mime_type !== undefined && typeof file.mime_type !== "string")) {
    throw new RequestError(400, "ChatGPTから渡された有効な添付情報を指定してください。");
  }
  const id = await originalId(file.file_id);
  const existing = await env.ORIGINALS.head(id);
  if (existing) return acceptRegistration(env, context, url, existing);
  const source = await fetchAttachment(file.download_url, env, fetch);
  const saved = await saveOriginal(env, id, source.bytes, file.file_name, file.mime_type ?? source.mimeType);
  return acceptRegistration(env, context, url, saved);
}

// WebとMCPの検索語を検証し、指定がなければ同じ方式を使う。
function searchParameters(env, args) {
  const query = validateSearchQuery(args?.query);
  const mode = args?.mode ?? (semanticEnabled(env) ? "hybrid" : "text");
  if (!SEARCH_MODES.includes(mode)) {
    throw new RequestError(400, "検索方式を指定できません。");
  }
  return { query, mode };
}

// 検索結果に現在も取得できる原本へのリンクを付ける。
async function searchOriginals(env, url, { query, mode }, includeLibrary = false, includeMatchDetails = false) {
  const exact = mode === "semantic" ? [] : await findIndexedText(env, query);
  let semantic = [];
  let searchVector;
  let semanticUnavailable = false;
  if (mode !== "text") {
    try {
      searchVector = await embedSearchQuery(env, query);
      semantic = await findSemanticOriginals(env, searchVector);
    } catch (error) {
      if (mode === "semantic") throw error;
      searchVector = undefined;
      semanticUnavailable = true;
      if (error instanceof RequestError) console.warn(error.message);
    }
  }
  // 部分一致だけで上限を使い切らず、類似候補も結果に含める。
  const candidates = [];
  for (let index = 0; index < Math.max(exact.length, semantic.length); index += 1) {
    if (exact[index]) candidates.push(exact[index]);
    if (semantic[index]) candidates.push(semantic[index]);
  }
  const matches = await resolveSearchLinks(env, url, candidates);
  let results = includeLibrary ? await describeLibraryMatches(env, url, matches) : matches;
  if (includeMatchDetails && results.length) results = await addSearchMatchDetails(env, query, mode, searchVector, results);
  else results = results.map(({ matchedIds, ...match }) => match);
  return semanticUnavailable ? { results, semanticUnavailable } : { results };
}

// 表示される資料とその添付に、同じ検索語での一致の内訳を付ける。
async function addSearchMatchDetails(env, query, mode, searchVector, matches) {
  const matchIds = matches.map(({ id }) => id);
  const { results: attachments } = await env.DB.prepare(`
    SELECT note_id, attachment_id, path FROM note_attachments
    WHERE note_id IN (SELECT value FROM json_each(?))
    ORDER BY note_id, path
  `).bind(JSON.stringify(matchIds)).all();
  const ids = [...new Set([...matchIds, ...attachments.map(({ attachment_id }) => attachment_id)])];
  const [partial, semantic] = await Promise.all([
    findPartialMatchIds(env, query, ids),
    searchVector ? scoreSemanticPassages(env, searchVector, ids) : new Map(),
  ]);
  const details = new Map(matchIds.map((id) => [id, [{
    similarity: semantic.get(id)?.score ?? null,
    partialMatch: partial.has(id),
  }]]));
  for (const { note_id, attachment_id, path } of attachments) {
    details.get(note_id).push({
      path,
      similarity: semantic.get(attachment_id)?.score ?? null,
      partialMatch: partial.has(attachment_id),
    });
  }
  return matches.map(({ matchedIds, ...match }) => {
    const matchDetails = details.get(match.id);
    const matchedAttachments = attachments.filter(({ note_id, attachment_id }) => note_id === match.id && (
      matchedIds.includes(attachment_id) || (mode !== "semantic" && partial.has(attachment_id))
        || (mode !== "text" && semantic.get(attachment_id)?.eligible)
    ));
    const scores = [semantic.get(match.id)?.score,
      ...matchedAttachments.map(({ attachment_id }) => semantic.get(attachment_id)?.score)]
      .filter((score) => score != null);
    return { ...match, matchDetails, matchSimilarity: scores.length ? Math.max(...scores) : null };
  });
}

// 一致した添付を参照元メモにまとめてから、重複を除いて原本リンクを付ける。
async function resolveSearchLinks(env, url, matches) {
  if (!matches.length) return [];
  const ids = [...new Set(matches.map(({ id }) => id))];
  const { results: relations } = await env.DB.prepare(`
    SELECT DISTINCT relation.attachment_id, relation.note_id
    FROM note_attachments AS relation
    JOIN current_library_documents AS parent ON parent.id = relation.note_id
    WHERE relation.attachment_id IN (SELECT value FROM json_each(?)) AND parent.trashedAt IS NULL
    ORDER BY relation.note_id
  `).bind(JSON.stringify(ids)).all();
  const parents = new Map();
  for (const { attachment_id, note_id } of relations) {
    if (!parents.has(attachment_id)) parents.set(attachment_id, []);
    parents.get(attachment_id).push(note_id);
  }
  const unique = new Map();
  for (const match of matches) {
    const targets = parents.get(match.id) ?? [match.id];
    if (unique.size >= SEARCH_RESULT_LIMIT && !targets.some((id) => unique.has(id))) continue;
    for (const id of targets) {
      if (!unique.has(id)) {
        const { location, ...item } = match;
        unique.set(id, { ...item, id, ...(id === match.id && location ? { location } : {}), matchedIds: [] });
      }
      const group = unique.get(id);
      if (id === match.id && !group.matchedIds.includes(id)) {
        group.excerpt = match.excerpt;
        if (match.location) group.location = match.location;
      }
      if (!group.matchedIds.includes(match.id)) group.matchedIds.push(match.id);
    }
  }
  const results = await Promise.all([...unique.values()].map(async ({
    id, excerpt, location, matchedIds,
  }) => {
    const object = await env.ORIGINALS.head(id);
    const reference = location ? { location } : {};
    return object ? {
      ...await describeOriginal(env, url, object), excerpt, ...reference, matchedIds, ...await noteContext(env, url, object, false),
    } : null;
  }));
  return results.filter(Boolean);
}

// 全件を取得して同じ資料の重複だけを除き、回答とカードへ同じ結果を渡す。
async function searchForWidget(env, url, searches) {
  if (!Array.isArray(searches) || !searches.length || searches.length > MAX_RENDERED_SEARCH_RESULTS) {
    throw new RequestError(400, "表示する検索語と検索方式を確認してください。");
  }
  const conditions = searches.map((search) => searchParameters(env, search));
  const checked = new Map();
  const matches = new Map();
  let semanticUnavailable = false;
  for (const condition of conditions) {
    const key = JSON.stringify(condition);
    if (checked.has(key)) continue;
    checked.set(key, condition);
    const search = await searchOriginals(env, url, condition, true);
    semanticUnavailable ||= Boolean(search.semanticUnavailable);
    for (const item of search.results) {
      if (!matches.has(item.id)) matches.set(item.id, { ...item, title: item.name });
      if (matches.size >= MAX_RENDERED_SEARCH_RESULTS) break;
    }
    if (matches.size >= MAX_RENDERED_SEARCH_RESULTS) break;
  }
  const results = numberedSearchResults(env, url, [...matches.values()]);
  return {
    structuredContent: { results, search: conditions[0], ...(semanticUnavailable ? { semanticUnavailable } : {}) },
    content: [{ type: "text", text: searchResultText(results) }],
    _meta: {
      searchResults: await searchUiResults(env, url, results), searches: [...checked.values()], semanticUnavailable, buildVersion,
    },
  };
}

// SitesのステートレスJSON-RPCを処理する。
async function handleMcp(request, env, context, url, accessMode) {
  let message;
  try {
    message = JSON.parse(new TextDecoder().decode(await readBounded(request.body, MCP_REQUEST_BYTES)));
  } catch (error) {
    if (error instanceof RequestError) throw error;
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON" } });
  }
  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
  }
  if (!Object.hasOwn(message, "id")) return new Response(null, { status: 202 });
  const reply = (result) => Response.json({ jsonrpc: "2.0", id: message.id, result });
  const invalidParams = (text) => Response.json({
    jsonrpc: "2.0", id: message.id, error: { code: -32602, message: text },
  });
  const capabilities = { tools: {}, resources: {} };
  switch (message.method) {
    case "server/discover":
      return reply({ supportedVersions: [MCP_VERSION], capabilities, ...MCP_RESPONSE_CACHE });
    case "initialize":
      return reply({
        protocolVersion: MCP_VERSION,
        capabilities,
        serverInfo: { name: "MitamaPokke", title: "MITAMA POKKE", version: "0.2.0" },
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS, ...MCP_RESPONSE_CACHE });
    case "resources/list":
      return reply({ resources: [SEARCH_UI], ...MCP_RESPONSE_CACHE });
    case "resources/read": {
      const resource = searchUiResource(env, url, message.params?.uri);
      if (!resource) return invalidParams("Unknown resource");
      return reply({ resultType: "complete", contents: [resource], ...MCP_RESPONSE_CACHE });
    }
    case "tools/call": {
      if (!accessMode && !authorizedMcp(request, env)) {
        return new Response(null, { status: 401 });
      }
      try {
        let result;
        switch (message.params?.name) {
          case "register_attachment":
            result = await registerAttachment(env, context, url, message.params.arguments?.file);
            break;
          case "register_note": {
            const { note, attachments } = await saveMcpNote(message.params.arguments, env);
            await Promise.all(attachments.map((attachment) => scheduleSearchIndex(env, context, attachment)));
            const item = await linkedLibraryItem(env, note.key);
            result = {
              ...await acceptRegistration(env, context, url, note),
              title: item.name || note.customMetadata.fileName,
              webUrl: documentLink(env.PUBLIC_BASE_URL || url, note.key),
              trashedAt: item.trashedAt ?? null,
            };
            break;
          }
          case "trash_note": {
            const note = await requireOriginal(env, message.params.arguments?.id);
            if (!originalFormat(note)) throw new RequestError(400, "削除対象のメモを指定してください。");
            const trashedAt = await setLibraryTrash(env, note.key, true);
            result = {
              id: note.key, title: note.customMetadata.fileName, trashedAt,
              webUrl: new URL("/", env.PUBLIC_BASE_URL || url).href,
              message: "メモをゴミ箱に移しました。Webのゴミ箱から復元できます。",
            };
            break;
          }
          case "get_original": {
            const object = await requireOriginal(env, message.params.arguments?.id);
            result = await describeRegistration(env, url, object, await originalIndexStatuses(env, object));
            break;
          }
          case "search_originals": {
            const args = message.params.arguments;
            const additional = args?.additional_searches ?? [];
            if (!Array.isArray(additional) || additional.length >= MAX_RENDERED_SEARCH_RESULTS) {
              throw new RequestError(400, "追加の検索条件を確認してください。");
            }
            return reply(await searchForWidget(env, url, [args, ...additional]));
          }
          case "render_search_results": {
            // 以前のツール定義から呼ばれた場合も、検索条件の全件を表示する。
            const searches = message.params.arguments?.searches;
            if (!searches) throw new RequestError(400, "検索語を指定して検索をやり直してください。");
            return reply(await searchForWidget(env, url, searches));
          }
          default:
            return invalidParams("Unknown tool");
        }
        return reply({ structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }] });
      } catch (error) {
        const text = error instanceof RequestError ? error.message : "原本の処理に失敗しました。";
        return reply({ isError: true, content: [{ type: "text", text }] });
      }
    }
    default:
      return Response.json({
        jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" },
      });
  }
}

// MCP、API、期限付きダウンロードと、ベクトル索引の定期同期を実行する。
export default {
  async scheduled(event, env) {
    await Promise.all([syncVectorIndex(env), recoverBackgroundImports(env), expireShareDrafts(env, event?.scheduledTime)]);
  },

  async queue(batch, env) {
    const imports = [];
    for (const message of batch.messages) {
      if (message.body?.kind === "media-index") await consumeMediaIndexQueue(env, message);
      else imports.push(message);
    }
    if (imports.length) await consumeImportQueue({ messages: imports }, env);
  },

  async fetch(request, env, context) {
    const url = new URL(request.url);
    const locale = localeFromCookie(request.headers.get("cookie") ?? "");
    const shortcutLocale = url.pathname === "/api/share/iphone" && request.method === "POST"
      ? supportedLocale(request.headers.get("X-Mitamapokke-Locale")) : undefined;
    try {
      const standaloneOwner = usesStandaloneOwnerLogin(env);
      const id = url.pathname.slice("/files/".length);
      if ((request.method === "GET" || (request.method === "HEAD" && url.searchParams.get("preview") === "1"))
          && url.pathname.startsWith("/files/") && DOCUMENT_ID.test(id)) {
        if (standaloneOwner) env = await withStandaloneOwnerKeys(env);
        return await downloadOriginal(env, url, id, request);
      }
      // ウィジェットのコードとPDFの描画用データを、会話内の別オリジンから読み込めるようにする。
      if (request.method === "GET" && url.pathname === "/files/mcp-preview/search.js") {
        return new Response(searchWidgetScript, { headers: {
          "content-type": "text/javascript; charset=utf-8", "access-control-allow-origin": "*",
          "cache-control": "no-cache", "x-content-type-options": "nosniff",
        } });
      }
      if (request.method === "GET" && url.pathname === "/files/mcp-preview/pdf") {
        return servePdfAsset(url.searchParams.get("asset"), true);
      }
      const accessMode = usesCloudflareAccess(env);
      const ownerLogin = usesOwnerLogin(env);
      // インストール情報と共有受信用コードは、ブラウザーのログイン前から取得できる。
      const webAvailable = accessMode || ownerLogin || localPreviewEnabled(env, url) || webUiEnabled(env, url);
      const shareAvailable = !standaloneOwner && (url.protocol === "https:" || url.hostname === "127.0.0.1");
      if (request.method === "GET" && url.pathname === "/manifest.webmanifest" && webAvailable) {
        const manifest = { ...webAppManifest, lang: locale, ...(shareAvailable && { share_target: webAppShareTarget }) };
        return Response.json(manifest, { headers: {
          "content-type": "application/manifest+json; charset=utf-8", "cache-control": "no-cache",
          "x-content-type-options": "nosniff",
        } });
      }
      if (request.method === "GET" && url.pathname === "/share-worker.js" && shareAvailable && webAvailable) {
        return new Response(shareWorker, { headers: {
          "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache",
          "x-content-type-options": "nosniff",
        } });
      }
      if (request.method === "POST" && url.pathname === "/share-target" && shareAvailable && webAvailable) {
        return Response.redirect(new URL("/?share-error=unavailable", url), 303);
      }
      // 共有内容の取得と保存には、ブラウザーの認証と一件専用の識別子を使う。
      if (accessMode && url.protocol === "https:" && url.pathname === shareComposerPath) {
        const opening = request.method === "GET";
        if (!opening && request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "GET, POST" } });
        const denied = ownerLogin ? await checkOwnerLoginRequest(request, env, context, url)
          : await checkAccessRequest(request, env, context, url);
        if (opening) return denied ? shareComposerPage(ownerLogin, locale) : serveWebUi(env, url, false, true, locale);
        if (denied) return denied;
        return await handleShareComposer(request, env, url, async (text, ids, labels, format) => {
          const { note, attachments } = await saveSharedNote(request, env, text, ids, labels, format, locale);
          await Promise.all([note, ...attachments].map((object) => scheduleSearchIndex(env, context, object)));
          return note.key;
        });
      }
      // Apple端末の共有入口はAccessと登録専用トークンの両方で保護する。
      if (request.method === "POST" && url.pathname === "/api/share/iphone" && accessMode && url.protocol === "https:") {
        if (!context.access || !matchesBearer(request, env.IPHONE_SHARE_INGEST_TOKEN)) {
          return Response.json({ error: translateError(shortcutLocale, "MITAMA POKKEに送る認証情報を確認してください。") }, {
            status: 401, headers: { "cache-control": "no-store" },
          });
        }
        const mode = request.headers.get("x-share-note");
        if (mode === null) return await registerSharedItem(request, env, context, true);
        const result = await saveShortcutNote(request, env, mode);
        const headers = { "cache-control": "no-store" };
        if (!result.note) return Response.json(result, { status: 201, headers });
        await Promise.all(result.attachments.map((attachment) => scheduleSearchIndex(env, context, attachment)));
        const statuses = await originalIndexStatuses(env, result.note, context);
        return Response.json({ id: result.note.key, ...statuses }, { status: 201, headers });
      }
      // ログイン前のページにも、本体と共通のスタイルとロゴを配信する。
      if ((accessMode || ownerLogin) && request.method === "GET") {
        if (url.pathname === "/ui.css") return new Response(webStyles, {
          headers: { "content-type": "text/css; charset=utf-8", "cache-control": "no-cache", "x-content-type-options": "nosniff" },
        });
        if (url.pathname === "/app-icons/icon-192.png" || url.pathname === "/app-icons/icon-512.png") {
          return new Response(url.pathname.endsWith("192.png") ? appIcon192 : appIcon512, {
            headers: { "content-type": "image/png", "x-content-type-options": "nosniff" },
          });
        }
        const icon = webOAuthIcons.get(url.pathname);
        if (icon) return new Response(icon[0], {
          headers: {
            "content-type": icon[1],
            "cache-control": "public, max-age=86400",
            "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
            "x-content-type-options": "nosniff",
          },
        });
      }
      if (ownerLogin) {
        if (standaloneOwner) env = await withStandaloneOwnerKeys(env);
        const denied = await checkOwnerLoginRequest(request, env, context, url);
        if (denied) return denied;
        // ブラウザー専用APIの認証を確認した後に、外部APIと同じ処理へ渡す。
        if (url.pathname.startsWith("/web/api/")) url.pathname = url.pathname.slice("/web".length);
      } else if (accessMode) {
        const denied = await checkAccessRequest(request, env, context, url);
        if (denied) return denied;
      }
      const webAppAsset = webAppAssets[url.pathname];
      if (request.method === "GET" && webAppAsset && webAvailable) {
        const [body, contentType] = webAppAsset;
        return new Response(body, { headers: { "content-type": contentType, "x-content-type-options": "nosniff" } });
      }
      if (request.method === "GET" && (url.pathname === "/ui.js" || url.pathname === "/ui.css")) {
        if (!webAvailable) return new Response(null, { status: 404 });
        const script = url.pathname === "/ui.js";
        if (script && url.searchParams.has("pdf")) return servePdfAsset(url.searchParams.get("pdf"));
        return new Response(script ? webScript : webStyles, { headers: {
          "content-type": script ? "text/javascript; charset=utf-8" : "text/css; charset=utf-8",
          "cache-control": "no-cache",
          "x-content-type-options": "nosniff",
        } });
      }
      if (request.method === "GET" && url.pathname === "/") {
        if (accessMode || ownerLogin) return serveWebUi(env, url, false, true, locale);
        if (localPreviewEnabled(env, url)) return serveWebUi(env, url, false, false, locale);
        if (webUiEnabled(env, url)) return serveWebUi(env, url, true, false, locale);
        return new Response("MITAMA POKKE — 添付ファイル登録の検証環境\n", {
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
      if (url.pathname === "/mcp") {
        if (request.method !== "POST") {
          return new Response(null, { status: 405, headers: { allow: "POST" } });
        }
        return await handleMcp(request, env, context, url, accessMode);
      }
      const httpAuthorized = accessMode || ownerLogin || authorizedHttpApi(request, env, url);
      if (request.method === "POST" && url.pathname === "/api/share" && shareAvailable) {
        const shortcutAuthorized = !accessMode && url.protocol === "https:" && matchesBearer(request, env.SHARE_INGEST_TOKEN);
        if (!shortcutAuthorized && !httpAuthorized) return new Response(null, { status: 401 });
        return await registerSharedItem(request, env, context);
      }
      if (url.pathname.startsWith("/api/keep/") || /^\/api\/imports(?:\/|$)/.test(url.pathname)) {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        return await handleNoteImport(request, env, url, context);
      }
      if (url.pathname === "/api/library/sync" && request.method === "POST") {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        return Response.json(await syncLibrary(env), { headers: { "cache-control": "no-store" } });
      }
      if (url.pathname === "/api/library/trash/empty" && request.method === "POST") {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        return Response.json(await emptyLibraryTrash(env, url.searchParams), { headers: { "cache-control": "no-store" } });
      }
      if (url.pathname === "/api/library" && request.method === "GET") {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        return Response.json(await listLibrary(env, url.searchParams, url), { headers: { "cache-control": "no-store" } });
      }
      if (url.pathname === "/api/library/revision" && request.method === "GET") {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        const revision = await env.DB.prepare("SELECT revision FROM library_revision WHERE singleton = 1").first();
        return Response.json(revision, { headers: { "cache-control": "no-store" } });
      }
      const libraryRoute = /^\/api\/library\/([a-f0-9]{32}|[a-f0-9]{64})$/.exec(url.pathname);
      if (libraryRoute && request.method === "PATCH") {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        const { metadataChanged, ...result } = await updateLibraryItem(request, env, libraryRoute[1]);
        if (metadataChanged) await scheduleSearchIndex(env, context, await requireOriginal(env, result.id));
        return Response.json(result);
      }
      if (request.method === "POST" && url.pathname === "/api/notes") {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        const { note, attachments } = await saveWebNote(request, env);
        await Promise.all(attachments.map((attachment) => scheduleSearchIndex(env, context, attachment)));
        return Response.json(await acceptRegistration(env, context, url, note), { status: 201 });
      }
      // 一覧カードで使う短い本文プレビューを返す。
      const notePreviewRoute = /^\/api\/notes\/([a-f0-9]{32}|[a-f0-9]{64})\/preview$/.exec(url.pathname);
      if (request.method === "GET" && notePreviewRoute) {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        return Response.json(await loadWebNoteCardPreview(env, notePreviewRoute[1]), { headers: { "cache-control": "no-store" } });
      }
      if (request.method === "POST" && url.pathname === "/api/uploads") {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        return Response.json(await startWebUpload(request, env), { status: 201 });
      }
      const uploadRoute = /^\/api\/uploads\/([a-f0-9]{32})(?:\/(\d+))?$/.exec(url.pathname);
      if (uploadRoute) {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        const [, id, partNumber] = uploadRoute;
        if (request.method === "PUT" && partNumber) {
          return Response.json(await writeWebUploadPart(request, env, id, Number(partNumber)));
        }
        if (request.method === "POST" && !partNumber) {
          const original = await finishWebUpload(request, env, id);
          if (original.customMetadata.noteAttachment === "staged") return Response.json({ id }, { status: 201 });
          await catalogStatement(env.DB, original).run();
          return Response.json(await acceptRegistration(env, context, url, original), { status: 201 });
        }
        if (request.method === "DELETE" && !partNumber) {
          await abortWebUpload(env, id);
          return Response.json({});
        }
        return new Response(null, { status: 405 });
      }
      const noteRoute = /^\/api\/notes\/([a-f0-9]{32}|[a-f0-9]{64})$/.exec(url.pathname);
      if (request.method === "GET" && noteRoute) {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        return Response.json(await loadWebNote(env, url, noteRoute[1]), { headers: { "cache-control": "no-store" } });
      }
      if (request.method === "PATCH" && noteRoute) {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        const original = await requireOriginal(env, noteRoute[1]);
        const { saved, attachments } = await saveNoteEdit(request, env, original);
        if (saved.format || saved.labels) await scheduleSearchIndex(env, context, original);
        await Promise.all(attachments.map((attachment) => scheduleSearchIndex(env, context, attachment)));
        return Response.json({ ...saved, ...await searchStatuses(env, saved.id, true) }, { headers: { "cache-control": "no-store" } });
      }
      if (request.method === "POST" && url.pathname === "/api/files") {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        let fileName;
        try {
          fileName = decodeURIComponent(request.headers.get("x-file-name") ?? "");
        } catch {
          throw new RequestError(400, "ファイル名をURLエンコードしてください。");
        }
        const bytes = await readOriginal(request);
        const id = await originalId();
        const saved = await saveOriginal(env, id, bytes, fileName, request.headers.get("content-type"));
        return Response.json(await acceptRegistration(env, context, url, saved), { status: 201 });
      }
      if (request.method === "POST" && url.pathname === "/api/search/reindex") {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        const bytes = await readBounded(request.body, 256);
        let input;
        try {
          input = JSON.parse(new TextDecoder().decode(bytes));
        } catch {
          throw new RequestError(400, "索引化の再開位置を読み取れませんでした。");
        }
        return Response.json(await reindexExisting(env, input?.after ?? ""), { headers: { "cache-control": "no-store" } });
      }
      if (request.method === "POST" && url.pathname === "/api/search") {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        const body = await readBounded(request.body, 4096);
        let args;
        try {
          args = JSON.parse(new TextDecoder().decode(body));
        } catch {
          throw new RequestError(400, "検索語をJSONで指定してください。");
        }
        return Response.json(await searchOriginals(env, url, searchParameters(env, args),
          args?.includeLibrary === true, args?.includeMatchDetails === true), {
          headers: { "cache-control": "no-store" },
        });
      }
      const indexRoute = /^\/api\/files\/([^/]+)\/index$/.exec(url.pathname);
      if (indexRoute && (request.method === "GET" || request.method === "POST")) {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        const object = await requireOriginal(env, indexRoute[1]);
        const id = object.key;
        if (request.method === "GET") {
          return Response.json({ id, ...await originalIndexStatuses(env, object) });
        }
        const { results } = await env.DB.prepare("SELECT DISTINCT attachment_id FROM note_attachments WHERE note_id = ?")
          .bind(id).all();
        for (const { attachment_id } of results) {
          const attachment = await env.ORIGINALS.head(attachment_id);
          if (attachment) await scheduleSearchIndex(env, context, attachment);
        }
        const statuses = await originalIndexStatuses(env, object, context);
        return Response.json({ id, ...statuses }, { status: statuses.indexStatus === "unavailable" ? 503 : 202 });
      }
      const originalRoute = /^\/api\/files\/([^/]+)$/.exec(url.pathname);
      if (request.method === "GET" && originalRoute) {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        const object = await requireOriginal(env, originalRoute[1]);
        const result = await describeRegistration(env, url, object, await originalIndexStatuses(env, object));
        if (url.searchParams.get("information") === "1") {
          const { results } = await env.DB.prepare(`
            SELECT passage.search_text FROM semantic_passages AS passage
            JOIN semantic_index AS state ON state.original_id = passage.original_id
            WHERE passage.original_id = ? AND state.state = 'indexed'
              AND passage.modality = 'image' AND passage.search_text IS NOT NULL
            ORDER BY passage.position
          `).bind(object.key).all();
          result.generatedText = results.map(({ search_text }) => search_text).join("\n\n");
        }
        if (url.searchParams.get("web") === "1") {
          result.webItem = await linkedLibraryItem(env, object.key);
        }
        return Response.json(result, {
          headers: { "cache-control": "no-store" },
        });
      }
      return new Response(null, { status: 404 });
    } catch (error) {
      if (error instanceof RequestError) return Response.json({ error: translateError(shortcutLocale, error.message) }, { status: error.status });
      return Response.json({ error: translateError(shortcutLocale, "原本の処理に失敗しました。") }, { status: 500 });
    }
  },
};
