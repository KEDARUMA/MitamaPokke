import { readBounded, RequestError } from "./originals.js";
import { webOAuthProviders } from "./web-oauth-providers.js";
import { authenticationPage } from "./auth-page.js";
import { localeFromCookie } from "./locale.js";
import { translate } from "./web/messages.js";
import { DOCUMENT_ID, DOCUMENT_LINK_KEY } from "./document-link.js";
import { shareComposerPath, webShareReceiptId, webShareResumeKey } from "./share-composer-link.js";

// ブラウザー用Cookieは用途ごとに分け、所有者の登録世代に結び付ける。
const ticketName = "__Host-mitamapokke-setup";
const sessionName = "__Host-mitamapokke-session";
const loginIntentName = "__Host-mitamapokke-login";
const encoder = new TextEncoder();
const hex64 = /^[a-f0-9]{64}$/;
const loginPattern = /^[a-zA-Z0-9_.@-]{1,64}$/;

// Cloudflare FreeのCPU枠を使わず、ブラウザーのWeb Cryptoでパスワードを導出する。
function credentialScript(locale) {
  return `
const form = document.querySelector("[data-salt]");
const password = form.querySelector("#password");
const confirmation = form.querySelector("#password-confirm");
const status = form.querySelector("[role=status]");
const button = form.querySelector("button");
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  if (confirmation && password.value !== confirmation.value) {
    status.textContent = ${JSON.stringify(translate(locale, "パスワードが一致しません。"))};
    confirmation.focus();
    return;
  }
  button.disabled = true;
  try {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.value), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({
      name: "PBKDF2", hash: "SHA-256", iterations: 600000,
      salt: Uint8Array.from(form.dataset.salt.match(/../g), (byte) => parseInt(byte, 16)),
    }, key, 256);
    form.elements.verifier.value = Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, "0")).join("");
    password.value = "";
    if (confirmation) confirmation.value = "";
    form.submit();
  } catch {
    status.textContent = ${JSON.stringify(translate(locale, "パスワードを処理できませんでした。もう一度お試しください。"))};
    button.disabled = false;
  }
});`;
}

// 経路単位のAccess設定を導入した環境でログイン方式の選択を有効にする。
export function usesOwnerLogin(env) {
  return env.AUTH_MODE === "cloudflare-access" && env.OWNER_LOGIN_CHOICES === "1";
}

// 公開入口、初期設定、外部OAuthの認証を、それぞれの入口で確認する。
export async function checkOwnerLoginRequest(request, env, context, url) {
  if (url.protocol !== "https:" || !hex64.test(env.WEB_AUTH_SECRET ?? "")) return empty(404);
  const route = url.pathname;
  const locale = localeFromCookie(request.headers.get("cookie") ?? "");
  if (route === "/logout") return logout(request, url);
  const owner = await env.DB.prepare(`
    SELECT email, auth_method, login_id, password_salt, password_digest, auth_generation, oauth_provider, oauth_subject
    FROM instance_owner WHERE singleton = 1
  `).first();
  const mutation = request.method !== "GET" && request.method !== "HEAD";
  const origin = request.headers.get("origin");
  const configured = (env.WEB_OAUTH_PROVIDERS ?? "").split(",");
  const providers = webOAuthProviders.filter(({ key }) => configured.includes(key));
  const oauth = route.startsWith("/auth/");
  const provider = oauth ? route.slice("/auth/".length) : null;
  const administrator = env.ACCESS_OWNER_EMAIL?.trim().toLowerCase();
  if (oauth && provider !== "cloudflare" && !providers.some(({ key }) => key === provider)) return empty(404);
  if (route === "/setup" || oauth || route === "/mcp" || route.startsWith("/api/")) {
    if (route === "/setup" && owner) return empty(404);
    const identity = await context.access?.getIdentity();
    const email = identity?.email?.trim().toLowerCase();
    if (oauth && provider !== "cloudflare") return handleLinkedOAuth(request, env, url, owner, identity, provider, administrator, locale);
    if (route === "/mcp" && env.MCP_OAUTH_IDPS !== undefined) {
      const denied = checkMcpOwner(env, owner, identity, email, administrator);
      if (denied) return denied;
    } else {
      if (!email || email !== administrator) {
        return empty(route === "/setup" ? 404 : email ? 403 : 401);
      }
      if (route === "/setup") return handleSetup(request, env, url, email, providers, locale);
      if (oauth) {
        if (request.method !== "GET") return empty(405);
        if (!owner) return empty(403);
        if (owner.email !== email || owner.oauth_provider !== provider) return empty(403);
        const intent = await readTicket(request, env, loginIntentName);
        if (owner.auth_method !== "cloudflare" || intent?.[1] !== owner.auth_generation) return redirect("/login");
        return finishLogin(env, owner.auth_generation, undefined, intent[2] === true);
      }
      if (!owner || owner.email !== email) return empty(403);
    }
    if (mutation && ["origin", "cookie", "sec-fetch-site"].some((name) => request.headers.has(name))
        && origin !== url.origin) return empty(403);
    return null;
  }

  const home = route === "/" && request.method === "GET";
  const linkedId = url.searchParams.get("open");
  const receiptId = url.searchParams.get("share");
  const linkedQuery = webShareReceiptId.test(receiptId ?? "") ? "?share=" + receiptId
    : DOCUMENT_ID.test(linkedId ?? "") ? "?open=" + linkedId : "";
  if (!owner) return home ? redirect("/setup") : empty(401);
  const session = await readTicket(request, env, sessionName);
  const authenticated = session?.[1] === owner.auth_generation;
  if (route === "/login") {
    if (authenticated) return redirect(url.searchParams.get("share") === "1" ? shareComposerPath : "/" + linkedQuery);
    if (owner.auth_method === "password") return handlePasswordLogin(request, env, url, owner, locale);
    const selected = owner.oauth_provider === "cloudflare" ? { key: "cloudflare", label: "Cloudflare" }
      : providers.find(({ key }) => key === owner.oauth_provider);
    if (!selected) {
      return authenticationPage("ログイン方法を確認してください", `<p>${translate(locale, "選択したログイン方法をCloudflare Accessで確認するか、初期設定をリセットしてください。")}</p>`, { status: 403, locale });
    }
    return handleOAuthLogin(request, env, url, owner, selected, locale);
  }
  if (!authenticated) return home ? redirect("/login" + linkedQuery) : empty(401);
  return mutation && origin !== url.origin ? empty(403) : null;
}

// 同一オリジンからの明示的な操作でだけOAuthログインを開始する。
async function handleOAuthLogin(request, env, url, owner, selected, locale) {
  const share = url.searchParams.get("share") === "1";
  if (request.method === "POST") {
    if (request.headers.get("origin") !== url.origin) return empty(403);
    return redirect("/login?oauth=1" + (share ? "&share=1" : ""),
      await issueTicket(env, loginIntentName, 900, owner.auth_generation, share));
  }
  if (request.method !== "GET") return empty(405);
  if (url.searchParams.get("oauth") === "1"
      && (await readTicket(request, env, loginIntentName))?.[1] === owner.auth_generation) {
    return oauthNavigationPage(locale, selected);
  }
  return authenticationPage("MitamaPokkeにログイン", `
    <form class="auth-form" method="post" action="${share ? "/login?share=1" : "/login"}">
      ${oauthButton(selected.key, translate(locale, "{provider}でログイン", { provider: selected.label }))}
    </form>`, { script: rememberLinkedDocument(url), locale });
}

// 認証画面を経由しても、資料や端末内の共有を同じブラウザータブで開く。
function rememberLinkedDocument(url) {
  const receipt = url.searchParams.get("share");
  if (webShareReceiptId.test(receipt ?? "")) {
    return `try {
      const key = ${JSON.stringify(webShareResumeKey)};
      const receipt = ${JSON.stringify(receipt)};
      const pending = JSON.parse(sessionStorage.getItem(key));
      if (pending?.id !== receipt) sessionStorage.setItem(key, JSON.stringify({ id: receipt }));
    } catch {}`;
  }
  const id = url.searchParams.get("open");
  return DOCUMENT_ID.test(id ?? "")
    ? `try { sessionStorage.setItem(${JSON.stringify(DOCUMENT_LINK_KEY)}, ${JSON.stringify(id)}); } catch {}`
    : "";
}

// MCPではAccessが検証したプロバイダーと、Webで登録した所有者を照合する。
function checkMcpOwner(env, owner, identity, email, administrator) {
  if (!email || identity.service_token_status) return empty(401);
  if (!owner || !administrator || owner.email !== administrator) return empty(403);
  const provider = owner.oauth_provider;
  let expectedIdp;
  try {
    expectedIdp = JSON.parse(env.MCP_OAUTH_IDPS)?.[provider];
  } catch {
    return empty(403);
  }
  if (typeof expectedIdp !== "string" || !expectedIdp || identity.idp?.id !== expectedIdp) return empty(403);
  if (provider === "cloudflare") return email === administrator ? null : empty(403);
  return owner.auth_method === "cloudflare" && owner.oauth_subject && owner.oauth_subject === identity.user_uuid
    ? null : empty(403);
}

// コードを確認した後だけ、方式を選ぶフォームに進める。
async function handleSetup(request, env, url, email, providers, locale) {
  const state = await env.DB.prepare("SELECT reset_digest FROM instance_setup WHERE singleton = 1").first();
  if (!state) return empty(404);
  const reset = state.reset_digest;
  const ticket = await readTicket(request, env, ticketName);
  const administrator = await sign(env, "setup-owner", email);
  const salt = ticket?.[1] === reset && ticket[4] === administrator ? ticket[2] : null;
  if (request.method === "GET") {
    if (!salt) return codePage(locale);
    const selected = providers.find(({ key }) => key === ticket[3]);
    if (url.searchParams.get("oauth") === "1" && selected) return oauthNavigationPage(locale, selected);
    return choicePage(locale, salt, providers);
  }
  if (request.method !== "POST") return empty(405);
  const form = await readForm(request, url);
  if (form.has("code")) {
    const code = form.get("code").trim();
    const expected = reset ?? env.INITIAL_SETUP_CODE;
    if (!hex64.test(code) || !hex64.test(expected ?? "")) return codePage(locale, true);
    const received = reset === null ? code : new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(code))).toHex();
    if (!crypto.subtle.timingSafeEqual(encoder.encode(received), encoder.encode(expected))) return codePage(locale, true);
    return redirect("/setup", await issueTicket(env, ticketName, 900, reset, randomHex(16), null, administrator));
  }
  if (!salt) return codePage(locale, true);
  const method = form.get("method");
  if (providers.some(({ key }) => key === method)) {
    return redirect("/setup?oauth=1", await issueTicket(env, ticketName, 900, reset, salt, method, administrator));
  }
  if (method !== "cloudflare" && method !== "password") return choicePage(locale, salt, providers, "ログイン方法を選んでください。");
  const id = method === "password" ? form.get("login_id")?.trim() : null;
  const verifier = form.get("verifier");
  if (method === "password" && (!loginPattern.test(id ?? "") || !hex64.test(verifier ?? ""))) {
    return choicePage(locale, salt, providers, "IDとパスワードを確認してください。");
  }

  const passwordSalt = method === "password" ? salt : null;
  const digest = passwordSalt ? await sign(env, "password", JSON.stringify([id, salt, verifier])) : null;
  return registerOwner(env, { email, method, id, passwordSalt, digest, reset });
}

// Accessが検証した連携先を、初期設定のチケットまたは登録済みのIDと照合する。
async function handleLinkedOAuth(request, env, url, owner, identity, provider, administrator, locale) {
  const email = identity?.email?.trim().toLowerCase();
  const subject = identity?.user_uuid;
  if (!email || typeof subject !== "string" || !subject || identity.service_token_status || !administrator) return empty(401);
  if (owner) {
    if (request.method !== "GET") return empty(405);
    if (owner.auth_method !== "cloudflare" || owner.oauth_provider !== provider) return empty(403);
    if (owner.oauth_subject) {
      if (owner.oauth_subject !== subject) return empty(403);
    } else if (owner.email !== email) {
      return empty(403);
    }
    const intent = await readTicket(request, env, loginIntentName);
    if (intent?.[1] !== owner.auth_generation) return redirect("/login");
    if (owner.oauth_subject) return finishLogin(env, owner.auth_generation, undefined, intent[2] === true);
    // 旧版で登録済みのアカウントは、以前のメールと一致したときだけ識別子へ移行する。
    const updated = await env.DB.prepare(`
      UPDATE instance_owner SET oauth_subject = ?
      WHERE singleton = 1 AND auth_generation = ? AND oauth_subject IS NULL
    `).bind(subject, owner.auth_generation).run();
    return updated.meta.changes ? finishLogin(env, owner.auth_generation, undefined, intent[2] === true) : redirect("/");
  }

  const ticket = await readTicket(request, env, ticketName);
  if (ticket?.[3] !== provider || ticket[4] !== await sign(env, "setup-owner", administrator)) return redirect("/setup");
  const state = await env.DB.prepare("SELECT reset_digest FROM instance_setup WHERE singleton = 1").first();
  if (!state || state.reset_digest !== ticket[1]) return redirect("/setup");
  if (request.method === "GET") {
    const verified = await issueTicket(env, ticketName, Math.max(1, ticket[0] - Math.floor(Date.now() / 1000)),
      ticket[1], ticket[2], provider, ticket[4], subject);
    const page = authenticationPage("ログイン先を確認", `
      <p class="auth-account-hint">${escapeHtml(email)}</p>
      <form class="auth-form" method="post" action="/auth/${provider}">
        <button class="primary">${translate(locale, "このアカウントを登録")}</button>
      </form>
      <p class="auth-account-hint"><a href="/setup">${translate(locale, "ログイン方法を選び直す")}</a></p>`, { locale });
    page.headers.append("set-cookie", verified);
    return page;
  }
  if (request.method !== "POST") return empty(405);
  if (request.headers.get("origin") !== url.origin || ticket[5] !== subject) return empty(403);
  return registerOwner(env, { email: administrator, method: "cloudflare", provider, subject, reset: ticket[1] });
}

// 認証方式を所有者の登録と同じ書き込みで確定する。
async function registerOwner(env, { email, method, provider = "cloudflare", subject = null, id = null, passwordSalt = null, digest = null, reset }) {
  const generation = randomHex(32);
  // コード再発行や同時登録があった場合は、先に確定した状態を維持する。
  const created = await env.DB.prepare(`
    INSERT INTO instance_owner (singleton, email, auth_method, login_id, password_salt, password_digest, auth_generation, oauth_provider, oauth_subject)
    SELECT singleton, ?, ?, ?, ?, ?, ?, ?, ? FROM instance_setup WHERE singleton = 1 AND reset_digest IS ?
    ON CONFLICT (singleton) DO NOTHING
  `).bind(email, method, id, passwordSalt, digest, generation, provider, subject, reset).run();
  return created.meta.changes ? finishLogin(env, generation, cookieHeader(ticketName, "", 0)) : empty(404);
}

// 認証プロバイダーから返ったメールアドレスは画面上の文字として表示する。
function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

// Workerの秘密鍵で検証値を照合し、試行回数を送信元単位で制限する。
async function handlePasswordLogin(request, env, url, owner, locale) {
  const share = url.searchParams.get("share") === "1";
  if (request.method === "GET") return loginPage(locale, owner.password_salt, "", 200, rememberLinkedDocument(url), share);
  if (request.method !== "POST") return empty(405);
  const form = await readForm(request, url);
  const source = await sign(env, "login-source", request.headers.get("cf-connecting-ip") ?? "unknown");
  const window = Math.floor(Date.now() / 60000);
  const [, attempt] = await env.DB.batch([
    env.DB.prepare("DELETE FROM owner_login_attempts WHERE window < ?").bind(window),
    env.DB.prepare(`
      INSERT INTO owner_login_attempts (source, window, count) VALUES (?, ?, 1)
      ON CONFLICT (source) DO UPDATE SET count = min(count + 1, 6) RETURNING count
    `).bind(source, window),
  ]);
  if (attempt.results[0].count > 5) return loginPage(locale, owner.password_salt, "しばらく待ってからログインしてください。", 429, "", share);
  const id = form.get("login_id")?.trim();
  const verifier = form.get("verifier");
  const matches = loginPattern.test(id ?? "") && hex64.test(verifier ?? "") && hex64.test(owner.password_digest ?? "")
    && await verify(env, "password", JSON.stringify([id, owner.password_salt, verifier]), owner.password_digest);
  if (!matches || id !== owner.login_id) return loginPage(locale, owner.password_salt, "IDまたはパスワードを確認してください。", 401, "", share);
  await env.DB.prepare("DELETE FROM owner_login_attempts WHERE source = ? AND window = ?").bind(source, window).run();
  return finishLogin(env, owner.auth_generation, undefined, share);
}

// リセット後の所有者登録に古いセッションを引き継がない。
async function finishLogin(env, generation, clearTicket, share = false) {
  return redirect(share ? shareComposerPath : "/", await issueTicket(env, sessionName, 43200, generation),
    cookieHeader(loginIntentName, "", 0), clearTicket);
}

// Cloudflareのセッション終了に進む前に、MitamaPokkeのCookieを破棄する。
function logout(request, url) {
  if (request.method !== "POST") return empty(405);
  if (request.headers.get("origin") !== url.origin) return empty(403);
  const response = empty(204);
  for (const name of [sessionName, loginIntentName, ticketName]) response.headers.append("set-cookie", cookieHeader(name, "", 0));
  return response;
}

// Cookieには有効期限と用途を含める。
async function issueTicket(env, name, seconds, ...fields) {
  const payload = btoa(JSON.stringify([Math.floor(Date.now() / 1000) + seconds, ...fields]))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return cookieHeader(name, payload + "." + await sign(env, name, payload), seconds);
}

// 署名の確認後にだけCookieの値を読み取る。
async function readTicket(request, env, name) {
  const entry = request.headers.get("cookie")?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(name + "="));
  const match = entry?.slice(name.length + 1).match(/^([a-zA-Z0-9_-]{1,600})\.([a-f0-9]{64})$/);
  if (!match) return null;
  const [, payload, signature] = match;
  if (!await verify(env, name, payload, signature)) return null;
  const value = JSON.parse(atob(payload.replaceAll("-", "+").replaceAll("_", "/")));
  return value[0] > Math.floor(Date.now() / 1000) ? value : null;
}

// HMAC鍵はD1に保存せず、Workerのシークレットから読み込む。
function signingKey(env) {
  return crypto.subtle.importKey("raw", Uint8Array.fromHex(env.WEB_AUTH_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

// 認証値の入力を用途ごとに分離する。
async function sign(env, purpose, payload) {
  return new Uint8Array(await crypto.subtle.sign("HMAC", await signingKey(env), encoder.encode(purpose + "\n" + payload))).toHex();
}

// 認証値の比較にはWeb Cryptoの検証APIを使う。
async function verify(env, purpose, payload, signature) {
  return crypto.subtle.verify("HMAC", await signingKey(env), Uint8Array.fromHex(signature), encoder.encode(purpose + "\n" + payload));
}

// ソルトと所有者登録の世代を生成する。
function randomHex(length) {
  return crypto.getRandomValues(new Uint8Array(length)).toHex();
}

// フォームの送信元とサイズを制限する。
async function readForm(request, url) {
  if (request.headers.get("origin") !== url.origin) throw new RequestError(403, "同じページから入力してください。");
  if (request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded") {
    throw new RequestError(415, "フォームから送信してください。");
  }
  return new URLSearchParams(new TextDecoder().decode(await readBounded(request.body, 2048)));
}

// ブラウザーのスクリプトからセッションCookieにアクセスさせない。
function cookieHeader(name, value, seconds) {
  return `${name}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;
}

// 認証結果はキャッシュさせない。
function redirect(path, ...cookies) {
  const headers = new Headers({ location: path, "cache-control": "no-store" });
  for (const cookie of cookies.filter(Boolean)) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}

// 認証エラーの詳細は本文に含めない。
function empty(status) {
  return new Response(null, { status, headers: { "cache-control": "no-store" } });
}

// 初期設定コードを受け取る画面を返す。
function codePage(locale, invalid = false) {
  return authenticationPage("MitamaPokkeの初期設定", `
    <form class="auth-form" method="post" action="/setup">
      <label for="code">${translate(locale, "初期設定コード")}</label>
      <input id="code" name="code" type="password" autocomplete="off" maxlength="64" required>
      <button class="primary">${translate(locale, "次へ")}</button>
    </form>`, { locale, error: invalid ? "初期設定コードを確認してください。" : "", status: invalid ? 403 : 200 });
}

// 登録済みのOAuthと専用ID・パスワードを、同じ画面から選べるようにする。
function choicePage(locale, salt, providers, error = "") {
  return authenticationPage("ログイン方法を選ぶ", `
    <form class="auth-form" method="post" action="/setup">
      ${oauthButton("cloudflare", translate(locale, "Cloudflareアカウントでログイン（OAuth）"))}
      ${providers.map(({ key, label }) => oauthButton(key, translate(locale, "{provider}でログイン", { provider: label }))).join("")}
    </form>
    <section class="auth-method" aria-labelledby="password-title">
      <h2 id="password-title">${translate(locale, "IDとパスワードを登録")}</h2>
      ${passwordForm(locale, "/setup", salt, true)}
    </section>
    <section class="auth-method auth-provider-guide" aria-labelledby="provider-guide-title">
      <h2 id="provider-guide-title">${translate(locale, "対応する認証プロバイダー")}</h2>
      <ul class="auth-provider-list">
        <li>Cloudflare</li>
        ${webOAuthProviders.map(({ label }) => `<li>${label}</li>`).join("")}
      </ul>
      <p>${translate(locale, "Cloudflare以外のログイン方法は、次の手順で追加できます。")}</p>
      <ol>
        <li>${translate(locale, "使いたいサービスでOAuthアプリを登録します。")}</li>
        <li>${translate(locale, "Cloudflare Zero Trustの「Integrations → Identity providers」に追加します。")}</li>
        <li>${translate(locale, "デプロイ時と同じフォルダーで {command} を再実行します。", {
          command: locale === "ja" ? "<code>npm run setup:cloudflare-ja</code>" : "<code>npm run setup:cloudflare</code>",
        })}</li>
      </ol>
      <p>${translate(locale, "登録したプロバイダーのログインボタンが、この画面に追加されます。")}</p>
      <p><a href="https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/">${translate(locale, "Cloudflareの設定ガイド")}</a></p>
    </section>`, { locale, error, status: error ? 400 : 200, script: credentialScript(locale) });
}

// ロゴは装飾とし、ボタンの名前は画面に表示する文字を使う。
function oauthButton(key, label) {
  return `<button class="oauth-option" name="method" value="${key}">
    <img class="oauth-icon" src="/oauth-icons/${key}" alt="">
    <span>${label}</span>
  </button>`;
}

// フォーム送信の転送先を同一オリジンに保ち、次のページから認証先へ移動する。
function oauthNavigationPage(locale, { key, label }) {
  const path = "/auth/" + key;
  return authenticationPage("ログイン画面を開いています", `
    <p class="auth-account-hint"><a href="${path}">${translate(locale, "{provider}のログイン画面を開く", { provider: label })}</a></p>`, {
    locale, script: `window.location.replace(${JSON.stringify(path)});`,
  });
}

// 専用ID・パスワードのログイン画面を返す。
function loginPage(locale, salt, error = "", status = 200, linkedDocument = "", share = false) {
  return authenticationPage("MitamaPokkeにログイン", passwordForm(locale, share ? "/login?share=1" : "/login", salt, false), {
    locale, error, status, script: linkedDocument + "\n" + credentialScript(locale),
  });
}

// パスワード欄にはnameを付けず、平文を送信しない。
function passwordForm(locale, path, salt, register) {
  return `<form class="auth-form" method="post" action="${path}" data-salt="${salt}">
    ${register ? '<input type="hidden" name="method" value="password">' : ""}
    <label for="login-id">ID</label>
    <input id="login-id" name="login_id" autocomplete="username" maxlength="64" required>
    <label for="password">${translate(locale, register ? "パスワード（15文字以上）" : "パスワード")}</label>
    <input id="password" type="password" ${register ? 'minlength="15"' : ""} maxlength="256" autocomplete="${register ? "new-password" : "current-password"}" required>
    ${register ? `<label for="password-confirm">${translate(locale, "パスワードを再入力")}</label><input id="password-confirm" type="password" maxlength="256" autocomplete="new-password" required>` : ""}
    <input type="hidden" name="verifier">
    <p role="status"></p>
    <button class="primary">${translate(locale, register ? "登録してログイン" : "ログイン")}</button>
  </form>`;
}
