-- 原本を再生したときの開始・終了時刻を秒で保持する。
ALTER TABLE semantic_passages ADD COLUMN start_seconds REAL;
ALTER TABLE semantic_passages ADD COLUMN end_seconds REAL;
