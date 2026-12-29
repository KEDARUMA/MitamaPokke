-- 管理者が再発行したコードのハッシュを保持する。初回はWorkerのシークレットを使う。
CREATE TABLE instance_setup (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  reset_digest TEXT
);

INSERT INTO instance_setup (singleton) VALUES (1);

-- コードの再発行と所有者登録の解除を同じ書き込みで行う。
CREATE TRIGGER reset_instance_owner
AFTER UPDATE OF reset_digest ON instance_setup
WHEN NEW.reset_digest IS NOT NULL AND NEW.reset_digest IS NOT OLD.reset_digest
BEGIN
  DELETE FROM instance_owner WHERE singleton = 1;
END;
