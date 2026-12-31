-- 音声・動画の原本ベクトルを、文書や画像と区別する。
ALTER TABLE semantic_passages ADD COLUMN media_kind TEXT CHECK (media_kind IN ('audio', 'video'));

-- 過去の時刻付き索引は原本に触れず破棄し、対象形式は再索引できる状態に戻す。
UPDATE semantic_index
SET state = 'skipped', next_position = 0, next_audio_segment = 0, run_token = NULL, error = NULL
WHERE original_id IN (SELECT original_id FROM semantic_passages WHERE start_seconds IS NOT NULL);
DELETE FROM semantic_passages WHERE start_seconds IS NOT NULL;
