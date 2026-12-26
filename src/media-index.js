import { RequestError } from "./originals.js";
import { embedText, embedVideoClips, transcribeSpeech } from "./workers-ai.js";

// 変換できるメディア形式を判定する。
const MEDIA_EXTENSIONS = /\.(aac|flac|m4a|mkv|mov|mp3|mp4|oga|ogg|wav|webm)$/i;
const MEDIA_MIME_TYPES = /^(audio\/(aac|flac|mp4|mpeg|ogg|wav|wave|webm|x-m4a|x-wav)|video\/(mp4|quicktime|webm|x-matroska))$/i;

// 変換サービスを有効にした環境だけ、音声と動画を意味索引に追加する。
export function timedMediaEnabled(env, object) {
  const { fileName = "", mimeType = "" } = object.customMetadata ?? {};
  return typeof env.MEDIA_API_TOKEN === "string" && env.MEDIA_API_TOKEN.length >= 32
    && (MEDIA_MIME_TYPES.test(mimeType)
      || (mimeType === "application/octet-stream" && MEDIA_EXTENSIONS.test(fileName)));
}

// 時刻付き発言と動画区間を索引に渡す。変換先はループバックに固定する。
export async function embedTimedMedia(env, object) {
  let response;
  try {
    response = await fetch("http://127.0.0.1:8793/prepare", {
      method: "POST",
      body: object.body,
      headers: { authorization: "Bearer " + env.MEDIA_API_TOKEN },
      redirect: "error",
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    throw new RequestError(502, "ローカルの音声・動画変換サービスに接続できませんでした。");
  }
  if (response.status === 422) {
    await response.body?.cancel();
    return [];
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new RequestError(502, "ローカルの音声・動画変換に失敗しました。");
  }
  const { wav, clips } = await response.json();
  const [speech, scenes] = await Promise.all([
    wav ? embedSpeech(env, wav) : [],
    embedScenes(env, clips),
  ]);
  return [...speech, ...scenes];
}

// 発言の時刻を保ったまま、通常の本文と同じモデルで索引化する。
async function embedSpeech(env, wav) {
  const segments = await transcribeSpeech(env, wav);
  const result = [];
  for (let offset = 0; offset < segments.length; offset += 12) {
    const batch = segments.slice(offset, offset + 12);
    const vectors = await embedText(env, batch.map(({ text }) => "title: none | text: " + text));
    result.push(...batch.map((segment, index) => ({ ...segment, embedding: vectors[index], modality: "text" })));
  }
  return result;
}

// 4秒ごとの動画を直接埋め込み、ヒットした区間を返せるようにする。
async function embedScenes(env, clips) {
  const result = [];
  for (let offset = 0; offset < clips.length; offset += 4) {
    const batch = clips.slice(offset, offset + 4);
    const vectors = await embedVideoClips(env, batch);
    result.push(...batch.map(({ start, end }, index) => ({
      text: "動画の場面", start, end, embedding: vectors[index], modality: "image",
    })));
  }
  return result;
}
