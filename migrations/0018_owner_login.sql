-- 既存の所有者はCloudflareログインを継続する。
ALTER TABLE instance_owner ADD COLUMN auth_method TEXT NOT NULL DEFAULT 'cloudflare' CHECK (auth_method IN ('cloudflare', 'password'));
ALTER TABLE instance_owner ADD COLUMN login_id TEXT;
ALTER TABLE instance_owner ADD COLUMN password_salt TEXT;
ALTER TABLE instance_owner ADD COLUMN password_digest TEXT;
ALTER TABLE instance_owner ADD COLUMN auth_generation TEXT NOT NULL DEFAULT '';

-- ログイン試行を送信元ごとに制限する。所有者をリセットしたときに消去する。
CREATE TABLE owner_login_attempts (
  source TEXT PRIMARY KEY,
  window INTEGER NOT NULL,
  count INTEGER NOT NULL
);

CREATE TRIGGER reset_owner_login_attempts
AFTER DELETE ON instance_owner
BEGIN
  DELETE FROM owner_login_attempts;
END;
