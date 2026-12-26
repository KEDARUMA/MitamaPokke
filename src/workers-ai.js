import { RequestError } from "./originals.js";

// 取得・照合で同じモデルと次元数を使う。
const MODEL = "@cf/google/embeddinggemma-2";
const DIMENSIONS = 256;
// Cloudflareの文字起こしモデルで発言の開始・終了時刻を取得する。
const SPEECH_MODEL = "@cf/openai/whisper-large-v3-turbo";

// 明示的に設定したCloudflareアカウントにだけ推論を送信する。
export function semanticEnabled(env) {
  return typeof env.WORKERS_AI_ACCOUNT_ID === "string"
    && /^[0-9a-f]{32}$/i.test(env.WORKERS_AI_ACCOUNT_ID)
    && typeof env.WORKERS_AI_API_TOKEN === "string"
    && env.WORKERS_AI_API_TOKEN.length > 0;
}

// Cloudflare Workers AIに直接リクエストし、検索用の単位ベクトルを返す。
export function embedText(env, inputs) {
  return runEmbedding(env, { input: inputs }, inputs.length);
}

// 画像の原本をデータURIとして渡す。
export async function embedImage(env, object, mimeType) {
  const bytes = new Uint8Array(await object.arrayBuffer());
  const url = `data:${mimeType};base64,${bytes.toBase64()}`;
  const [vector] = await runEmbedding(env, {
    messages: [[{ role: "user", content: [{ type: "image_url", image_url: { url } }] }]],
  }, 1);
  return vector;
}

// 音声を取り除いた動画の区間を、画面の動きごとベクトル化する。
export function embedVideoClips(env, clips) {
  const messages = clips.map((clip) => [{
    role: "user",
    content: [{ type: "video_url", video_url: { url: "data:video/mp4;base64," + clip.data } }],
  }]);
  return runEmbedding(env, { messages }, clips.length);
}

// 単一音声チャンネルのWAVから時刻付きの発言を取り出す。
export async function transcribeSpeech(env, wav) {
  const result = await runModel(env, SPEECH_MODEL, { audio: wav, vad_filter: true });
  if (!Array.isArray(result?.segments)) {
    throw new RequestError(502, "文字起こしの時刻を取得できませんでした。");
  }
  return result.segments.filter(({ start, end, text }) =>
    Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start && typeof text === "string" && text.trim()
  ).map(({ start, end, text }) => ({ start, end, text: text.trim() }));
}

// テキストと画像で共通の応答検証と正規化を行う。
async function runEmbedding(env, payload, count) {
  const { data } = await runModel(env, MODEL, { ...payload, dimensions: DIMENSIONS }) ?? {};
  if (!Array.isArray(data) || data.length !== count) {
    throw new RequestError(502, "Cloudflare Workers AIから不正な応答を受け取りました。");
  }
  const vectors = new Array(count);
  for (const item of data) {
    const { index, embedding } = item ?? {};
    if (!Number.isInteger(index) || index < 0 || index >= count || vectors[index]) {
      throw new RequestError(502, "埋め込みの順序を確認できませんでした。");
    }
    vectors[index] = normalize(embedding);
  }
  return vectors;
}

// 明示されたアカウントの推論先にだけAPIトークンを送る。
async function runModel(env, model, payload) {
  if (!semanticEnabled(env)) throw new RequestError(503, "意味検索が設定されていません。");
  const endpoint = "https://api.cloudflare.com/client/v4/accounts/"
    + env.WORKERS_AI_ACCOUNT_ID + "/ai/run/" + model;
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: "Bearer " + env.WORKERS_AI_API_TOKEN,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new RequestError(502, "Cloudflare Workers AIに接続できませんでした。");
  }
  if (!response.ok) {
    await response.body?.cancel();
    const detail = response.status === 401 || response.status === 403
      ? "Cloudflare Workers AIの認証に失敗しました。"
      : "Cloudflare Workers AIの推論に失敗しました。";
    throw new RequestError(502, detail);
  }

  const body = await response.json().catch(() => null);
  if (body?.success !== true) {
    throw new RequestError(502, "Cloudflare Workers AIから不正な応答を受け取りました。");
  }
  return body.result;
}

// ベクトルを正規化し、コサイン類似度を内積で計算できるようにする。
function normalize(vector) {
  if (!Array.isArray(vector) || vector.length !== DIMENSIONS || !vector.every(Number.isFinite)) {
    throw new RequestError(502, "埋め込みベクトルの形式を確認できませんでした。");
  }
  const magnitude = Math.hypot(...vector);
  if (!magnitude || !Number.isFinite(magnitude)) {
    throw new RequestError(502, "埋め込みベクトルの大きさを確認できませんでした。");
  }
  return vector.map((value) => value / magnitude);
}
