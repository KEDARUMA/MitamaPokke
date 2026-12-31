import { readBounded } from "./originals.js";
import { authenticationPage } from "./auth-page.js";
import { localeFromCookie } from "./locale.js";
import { translate } from "./web/messages.js";

// Accessを使う環境だけ、従来のトークン認証を切り替える。
export function usesCloudflareAccess(env) {
  return env.AUTH_MODE === "cloudflare-access";
}

// Accessが直接Workerに付けた認証情報と、事前指定した所有者を照合する。
export async function checkAccessRequest(request, env, context, url) {
  const setup = url.pathname === "/setup";
  const identity = url.protocol === "https:" ? await context.access?.getIdentity() : null;
  const email = normalizeEmail(identity?.email);
  const expectedEmail = normalizeEmail(env.ACCESS_OWNER_EMAIL);
  if (!email || !expectedEmail || email !== expectedEmail) {
    return emptyResponse(setup ? 404 : email ? 403 : 401);
  }

  const owner = await env.DB.prepare("SELECT email FROM instance_owner WHERE singleton = 1").first();
  if (setup) {
    if (owner) return emptyResponse(404);
    const state = await env.DB.prepare("SELECT reset_digest FROM instance_setup WHERE singleton = 1").first();
    if (!state) return emptyResponse(404);
    const resetDigest = state.reset_digest;
    const expected = resetDigest ?? env.INITIAL_SETUP_CODE;
    if (!/^[a-f0-9]{64}$/.test(expected ?? "")) return emptyResponse(404);
    return await handleSetup(request, env, url, email, expected, resetDigest);
  }
  if (!owner && request.method === "GET" && url.pathname === "/") {
    return new Response(null, { status: 303, headers: { location: "/setup", "cache-control": "no-store" } });
  }
  if (owner?.email !== email) return emptyResponse(403);

  // ブラウザーからの更新は同一オリジンに限定する。APIクライアントの認証はAccessが済ませている。
  const browserOrigin = request.headers.get("origin");
  const browserRequest = browserOrigin !== null || request.headers.has("sec-fetch-site") || request.headers.has("cookie");
  if (request.method !== "GET" && request.method !== "HEAD"
      && browserRequest && browserOrigin !== url.origin) {
    return emptyResponse(403);
  }
  return null;
}

// 設定した本人のメールアドレスを比較用に揃える。
function normalizeEmail(email) {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

// 認証や初期設定の応答を中継サーバーに保存させない。
function emptyResponse(status) {
  return new Response(null, { status, headers: { "cache-control": "no-store" } });
}

// 初期設定コードを確認し、同時に送信されても所有者は一度だけ登録する。
async function handleSetup(request, env, url, email, expected, resetDigest) {
  const locale = localeFromCookie(request.headers.get("cookie") ?? "");
  if (request.method === "GET") return setupPage(locale);
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { allow: "GET, POST", "cache-control": "no-store" } });
  }
  if (request.headers.get("origin") !== url.origin) return emptyResponse(403);
  if (request.headers.get("content-type")?.split(";", 1)[0] !== "application/x-www-form-urlencoded") {
    return emptyResponse(415);
  }
  const form = new URLSearchParams(new TextDecoder().decode(await readBounded(request.body, 1024)));
  const code = form.get("code")?.trim() ?? "";
  if (!/^[a-f0-9]{64}$/.test(code)) return setupPage(locale, true);
  const encoder = new TextEncoder();
  const received = resetDigest === null ? code
    : new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(code))).toHex();
  if (!crypto.subtle.timingSafeEqual(encoder.encode(received), encoder.encode(expected))) return setupPage(locale, true);

  // コードを照合してから保存するまでに再発行された場合は、古いリクエストを受け付けない。
  const result = await env.DB.prepare(`
    INSERT INTO instance_owner (singleton, email)
    SELECT singleton, ? FROM instance_setup WHERE singleton = 1 AND reset_digest IS ?
    ON CONFLICT (singleton) DO NOTHING
  `).bind(email, resetDigest).run();
  if (!result.meta.changes) return emptyResponse(404);
  return new Response(null, { status: 303, headers: { location: "/", "cache-control": "no-store" } });
}

// コードをURLや応答本文に出さず、同じオリジンのフォームで受け取る。
function setupPage(locale, invalid = false) {
  return authenticationPage("MITAMA POKKEの初期設定", `
    <form class="auth-form" method="post" action="/setup">
      <label for="setup-code">${translate(locale, "初期設定コード")}</label>
      <input type="password" id="setup-code" name="code" autocomplete="off" maxlength="64" required>
      <button class="primary" type="submit">${translate(locale, "設定を完了する")}</button>
    </form>`, {
    locale, status: invalid ? 403 : 200,
    error: invalid ? "初期設定コードを確認してください。" : "",
  });
}
