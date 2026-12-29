import {
  RequestError, describeOriginal, downloadOriginal, fetchAttachment,
  originalId, readBounded, readOriginal, saveOriginal,
} from "./originals.js";
import { checkAccessRequest, usesCloudflareAccess } from "./access-auth.js";
import { checkOwnerLoginRequest, usesOwnerLogin } from "./owner-login.js";
import { webOAuthIcons } from "./web-oauth-icons.js";
import { findIndexedText, validateSearchQuery } from "./text-index.js";
import { findSemanticOriginals } from "./semantic-index.js";
import { reindexExisting, scheduleSearchIndex, searchStatuses } from "./search-index.js";
import { semanticEnabled } from "./workers-ai.js";
import { consumeImportQueue, handleNoteImport, recoverBackgroundImports } from "./note-import.js";
import { importReference } from "./imported-notes.js";
import { parentNotes } from "./note-attachments.js";
import { loadWebNote, saveNoteEdit, saveWebNote } from "./web-notes.js";
import { describeLibraryMatches, listLibrary, syncLibrary, updateLibraryItem } from "./library.js";
import { catalogStatement } from "./library-store.js";
import { abortWebUpload, finishWebUpload, startWebUpload, webUploadLimit, writeWebUploadPart } from "./web-uploads.js";
import { saveSharedItem } from "./shared-registration.js";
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

// ホーム画面に追加するときのアプリ名、表示形式、アイコンを配信する。
const webAppManifest = {
  id: "/",
  name: "MitamaPokke",
  short_name: "MitamaPokke",
  lang: "ja",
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

// WebAPKが受け取ったデータはアプリ内の共有処理へ渡す。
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
function servePdfAsset(name) {
  const headers = { "cache-control": "no-cache", "x-content-type-options": "nosniff" };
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

// 原本IDとして受け付けるR2キーの形式。
const ORIGINAL_ID = /^(?:[a-f0-9]{32}|[a-f0-9]{64})$/;

// 添付の受け渡しに使用するSitesのMCPバージョン。
const MCP_VERSION = "2026-07-28";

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
        file: {
          type: "object",
          properties: {
            download_url: { type: "string" },
            file_id: { type: "string" },
            mime_type: { type: "string" },
            file_name: { type: "string" },
          },
          required: ["download_url", "file_id"],
          additionalProperties: false,
        },
      },
      required: ["file"],
      additionalProperties: false,
    },
    _meta: { "openai/fileParams": ["file"] },
  },
  {
    name: "get_original",
    title: "原本の参照リンクを発行する",
    description: "登録済み原本の新しい期限付きリンクと、現在の索引処理状態を返します。",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", pattern: ORIGINAL_ID.source } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "search_originals",
    title: "登録済みの資料を検索する",
    description: "登録済み資料を検索します。意味検索はテキスト、PDF、Excel、画像、音声・動画の発言と場面を横断します。原本リンクに加え、文書のページやセル範囲、音声・動画の該当時刻を返します。",
    annotations: { readOnlyHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", maxLength: 120 },
        mode: { type: "string", enum: ["text", "semantic", "hybrid"] },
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
function serveWebUi(env, url, requireToken, accessMode = false) {
  const nonce = crypto.randomUUID();
  // LANのログイン省略に対応したスクリプトを別URLで読み込む。
  const scriptUrl = localHttpPreviewEnabled(env, url) ? "/ui.js?local-preview=1" : "/ui.js";
  const html = previewPage.replace("LOCAL_SCRIPT_NONCE", nonce)
    .replace("WEB_UI_SCRIPT_URL", scriptUrl)
    .replace("LOCAL_SEMANTIC_ENABLED", String(semanticEnabled(env)))
    .replace("WEB_UI_UPLOAD_LIMIT", String(webUploadLimit(env) ?? ""))
    .replace("WEB_UI_REQUIRE_TOKEN", String(requireToken))
    .replace("WEB_UI_ACCESS_AUTH", String(accessMode))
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
  if (typeof id !== "string" || !ORIGINAL_ID.test(id)) {
    throw new RequestError(400, "正しい原本IDを指定してください。");
  }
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

// 検索結果に現在も取得できる原本へのリンクを付ける。
async function searchOriginals(env, url, args, includeLibrary = false) {
  const query = validateSearchQuery(args?.query);
  const mode = args?.mode ?? (semanticEnabled(env) ? "hybrid" : "text");
  if (!["text", "semantic", "hybrid"].includes(mode)) {
    throw new RequestError(400, "検索方式を指定できません。");
  }
  const exact = mode === "semantic" ? [] : await findIndexedText(env, query);
  let semantic = [];
  let semanticUnavailable = false;
  if (mode !== "text") {
    try {
      semantic = await findSemanticOriginals(env, query);
    } catch (error) {
      if (mode === "semantic") throw error;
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
  const results = includeLibrary ? await describeLibraryMatches(env, url, matches) : matches;
  return semanticUnavailable ? { results, semanticUnavailable } : { results };
}

// 部分一致を優先し、意味検索との重複を除いて原本リンクを付ける。
async function resolveSearchLinks(env, url, matches) {
  const unique = new Map();
  for (const match of matches) {
    if (!unique.has(match.id)) unique.set(match.id, match);
  }
  const results = await Promise.all([...unique.values()].slice(0, 10).map(async ({
    id, excerpt, startSeconds, endSeconds, matchType, location,
  }) => {
    const object = await env.ORIGINALS.head(id);
    const timing = matchType ? { startSeconds, endSeconds, matchType } : {};
    const reference = location ? { location } : {};
    return object ? {
      ...await describeOriginal(env, url, object), excerpt, ...timing, ...reference, ...await noteContext(env, url, object, false),
    } : null;
  }));
  return results.filter(Boolean);
}

// SitesのステートレスJSON-RPCを処理する。
async function handleMcp(request, env, context, url, accessMode) {
  let message;
  try {
    message = JSON.parse(new TextDecoder().decode(await readBounded(request.body, 32 * 1024)));
  } catch (error) {
    if (error instanceof RequestError) throw error;
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON" } });
  }
  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
  }
  if (!Object.hasOwn(message, "id")) return new Response(null, { status: 202 });
  const reply = (result) => Response.json({ jsonrpc: "2.0", id: message.id, result });
  switch (message.method) {
    case "server/discover":
      return reply({ supportedVersions: [MCP_VERSION], capabilities: { tools: {} } });
    case "initialize":
      return reply({
        protocolVersion: MCP_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "MitamaPokke", version: "0.1.0" },
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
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
          case "get_original": {
            const object = await requireOriginal(env, message.params.arguments?.id);
            result = await describeRegistration(env, url, object, await originalIndexStatuses(env, object));
            break;
          }
          case "search_originals":
            result = await searchOriginals(env, url, message.params.arguments);
            break;
          default:
            return Response.json({
              jsonrpc: "2.0", id: message.id, error: { code: -32602, message: "Unknown tool" },
            });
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
  async scheduled(_event, env) {
    await Promise.all([syncVectorIndex(env), recoverBackgroundImports(env)]);
  },

  async queue(batch, env) {
    await consumeImportQueue(batch, env);
  },

  async fetch(request, env, context) {
    const url = new URL(request.url);
    try {
      const id = url.pathname.slice("/files/".length);
      if ((request.method === "GET" || (request.method === "HEAD" && url.searchParams.get("preview") === "1"))
          && url.pathname.startsWith("/files/") && ORIGINAL_ID.test(id)) {
        return await downloadOriginal(env, url, id, request);
      }
      const accessMode = usesCloudflareAccess(env);
      // ログイン前のページにも、本体と共通のスタイルとロゴを配信する。
      if (accessMode && request.method === "GET") {
        if (url.pathname === "/ui.css") return new Response(webStyles, {
          headers: { "content-type": "text/css; charset=utf-8", "cache-control": "no-cache", "x-content-type-options": "nosniff" },
        });
        if (url.pathname === "/app-icons/icon-192.png") return new Response(appIcon192, {
          headers: { "content-type": "image/png", "x-content-type-options": "nosniff" },
        });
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
      const ownerLogin = usesOwnerLogin(env);
      if (ownerLogin) {
        const denied = await checkOwnerLoginRequest(request, env, context, url);
        if (denied) return denied;
        // ブラウザー専用APIの認証を確認した後に、外部APIと同じ処理へ渡す。
        if (url.pathname.startsWith("/web/api/")) url.pathname = url.pathname.slice("/web".length);
      } else if (accessMode) {
        const denied = await checkAccessRequest(request, env, context, url);
        if (denied) return denied;
      }
      const webAppAsset = webAppAssets[url.pathname];
      const webAvailable = accessMode || localPreviewEnabled(env, url) || webUiEnabled(env, url);
      const shareAvailable = url.protocol === "https:" || url.hostname === "127.0.0.1";
      if (request.method === "GET" && url.pathname === "/manifest.webmanifest" && webAvailable) {
        const manifest = shareAvailable ? { ...webAppManifest, share_target: webAppShareTarget } : webAppManifest;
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
        if (accessMode) return serveWebUi(env, url, false, true);
        if (localPreviewEnabled(env, url)) return serveWebUi(env, url, false);
        if (webUiEnabled(env, url)) return serveWebUi(env, url, true);
        return new Response("MitamaPokke — 添付ファイル登録の検証環境\n", {
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
      if (url.pathname === "/mcp") {
        if (request.method !== "POST") {
          return new Response(null, { status: 405, headers: { allow: "POST" } });
        }
        return await handleMcp(request, env, context, url, accessMode);
      }
      const httpAuthorized = accessMode || authorizedHttpApi(request, env, url);
      if (request.method === "POST" && url.pathname === "/api/share" && shareAvailable) {
        const shortcutAuthorized = !accessMode && url.protocol === "https:" && matchesBearer(request, env.SHARE_INGEST_TOKEN);
        if (!shortcutAuthorized && !httpAuthorized) return new Response(null, { status: 401 });
        const object = await saveSharedItem(request, env);
        const statuses = await originalIndexStatuses(env, object, context);
        return Response.json({ id: object.key, ...statuses }, { status: 201, headers: { "cache-control": "no-store" } });
      }
      if (url.pathname.startsWith("/api/keep/") || /^\/api\/imports(?:\/|$)/.test(url.pathname)) {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        return await handleNoteImport(request, env, url, context);
      }
      if (url.pathname === "/api/library/sync" && request.method === "POST") {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        return Response.json(await syncLibrary(env), { headers: { "cache-control": "no-store" } });
      }
      if (url.pathname === "/api/library" && request.method === "GET") {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        return Response.json(await listLibrary(env, url.searchParams, url), { headers: { "cache-control": "no-store" } });
      }
      const libraryRoute = /^\/api\/library\/([a-f0-9]{32}|[a-f0-9]{64})$/.exec(url.pathname);
      if (libraryRoute && request.method === "PATCH") {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        const { id, metadataChanged } = await updateLibraryItem(request, env, libraryRoute[1]);
        if (metadataChanged) await scheduleSearchIndex(env, context, await requireOriginal(env, id));
        return Response.json({ id });
      }
      if (request.method === "POST" && url.pathname === "/api/notes") {
        if (!httpAuthorized) return new Response(null, { status: 401 });
        const { note, attachments } = await saveWebNote(request, env);
        await Promise.all(attachments.map((attachment) => scheduleSearchIndex(env, context, attachment)));
        return Response.json(await acceptRegistration(env, context, url, note), { status: 201 });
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
        return Response.json(await searchOriginals(env, url, args, args?.includeLibrary === true), {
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
        return Response.json(await describeRegistration(env, url, object, await originalIndexStatuses(env, object)), {
          headers: { "cache-control": "no-store" },
        });
      }
      return new Response(null, { status: 404 });
    } catch (error) {
      if (error instanceof RequestError) return Response.json({ error: error.message }, { status: error.status });
      return Response.json({ error: "原本の処理に失敗しました。" }, { status: 500 });
    }
  },
};
