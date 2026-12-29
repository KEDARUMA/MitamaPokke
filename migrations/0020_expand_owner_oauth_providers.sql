-- 既存の所有者と選択済みのログイン方式を保持し、選べる方式だけを増やす。
ALTER TABLE instance_owner ADD COLUMN oauth_provider_next TEXT NOT NULL DEFAULT 'cloudflare'
  CHECK (oauth_provider_next IN (
    'cloudflare', 'google', 'google-workspace', 'github', 'microsoft',
    'facebook', 'linkedin', 'okta', 'onelogin'
  ));
UPDATE instance_owner SET oauth_provider_next = oauth_provider;
ALTER TABLE instance_owner DROP COLUMN oauth_provider;
ALTER TABLE instance_owner RENAME COLUMN oauth_provider_next TO oauth_provider;
