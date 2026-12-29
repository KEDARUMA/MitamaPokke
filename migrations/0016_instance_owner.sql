-- 初期設定で登録した所有者は、1環境につき1件に限定する。
CREATE TABLE instance_owner (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  email TEXT NOT NULL
);
