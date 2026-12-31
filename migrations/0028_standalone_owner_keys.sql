-- ボタン版の認証とダウンロードの鍵を、環境ごとに一度だけ保存する。
CREATE TABLE standalone_owner_keys (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  web_auth_secret TEXT NOT NULL,
  download_signing_key TEXT NOT NULL
);
