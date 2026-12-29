-- Cloudflare管理者のメールとは独立して、連携済みのAccessユーザーを保存する。
ALTER TABLE instance_owner ADD COLUMN oauth_subject TEXT;
