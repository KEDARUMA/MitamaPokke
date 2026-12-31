-- 音そのもののベクトルを、時刻付き発言と区別する。
ALTER TABLE semantic_passages ADD COLUMN audio_segment INTEGER NOT NULL DEFAULT 0 CHECK (audio_segment IN (0, 1));
-- 長い音源の再試行では、索引化済みの区間までを読み飛ばす。
ALTER TABLE semantic_index ADD COLUMN next_audio_segment INTEGER NOT NULL DEFAULT 0;
