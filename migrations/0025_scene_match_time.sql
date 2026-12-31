-- 場面の範囲に加え、実際に埋め込んだ代表画像の秒数を保存する。
ALTER TABLE semantic_passages ADD COLUMN match_seconds REAL;
