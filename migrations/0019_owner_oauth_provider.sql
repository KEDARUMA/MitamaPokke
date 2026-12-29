-- 従来のCloudflareログインを保持し、他のプロバイダーを選んだ場合だけ変更する。
ALTER TABLE instance_owner ADD COLUMN oauth_provider TEXT NOT NULL DEFAULT 'cloudflare'
  CHECK (oauth_provider IN ('cloudflare', 'google', 'microsoft', 'github'));
