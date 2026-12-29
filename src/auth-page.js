// 本体と同じヘッダー、パネル、フォームのスタイルで認証画面を返す。
export function authenticationPage(title, content, { error = "", status = 200, script = "" } = {}) {
  const nonce = crypto.randomUUID();
  return new Response(`<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | MitamaPokke</title><link rel="stylesheet" href="/ui.css"></head>
<body class="auth-page">
  <header class="site-header"><div class="header-inner">
    <span class="brand" role="img" aria-label="MitamaPokke">
      <img class="brand-icon" src="/app-icons/icon-192.png" alt="">
      <span class="brand-divider" aria-hidden="true"></span>
      <span class="brand-wordmark" aria-hidden="true"><span>MITAMA</span><span>POKKE</span></span>
    </span>
  </div></header>
  <main><section class="panel login-panel" aria-labelledby="auth-title">
    <div class="panel-heading"><h1 id="auth-title">${title}</h1></div>
    ${error ? `<p class="auth-error" role="alert">${error}</p>` : ""}
    ${content}
  </section></main>
  ${script ? `<script nonce="${nonce}">${script}</script>` : ""}
</body></html>`, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": `default-src 'none'; style-src 'self'; img-src 'self'; script-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
    },
  });
}
