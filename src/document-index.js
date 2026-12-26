import { RequestError } from "./originals.js";

// 認識する原本形式と、ループバックの読み取りサービスを使う条件。
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// MIME不明で登録された原本には拡張子も使う。
export function documentKind(env, object) {
  if (typeof env.DOCUMENT_API_TOKEN !== "string" || env.DOCUMENT_API_TOKEN.length < 32) return null;
  const { fileName = "", mimeType = "" } = object.customMetadata ?? {};
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType === XLSX_MIME) return "xlsx";
  if (mimeType === "application/octet-stream") return /\.(pdf|xlsx)$/i.exec(fileName)?.[1].toLowerCase() ?? null;
  return null;
}

// 原本をローカルで抽出し、本文と参照位置を受け取る。
export async function extractDocument(env, object, kind) {
  const passages = await readLocalDocument(env, object.body, kind);
  if (passages === null) return [];
  if (!Array.isArray(passages)) throw new RequestError(502, "文書の読み取り結果が不正です。");
  return passages;
}

// OneNoteのセクションをローカルパーサーで解析する。
export async function extractOneNoteSection(env, bytes) {
  const result = await readLocalDocument(env, bytes, "one");
  if (result === null) throw new RequestError(422, "OneNoteセクションを読み取れません。形式や容量を確認してください。");
  if (typeof result.title !== "string" || !Array.isArray(result.pages)) {
    throw new RequestError(502, "OneNoteセクションの読み取り結果が不正です。");
  }
  return result;
}

// 資料はループバックの読み取りサービスにだけ送る。
async function readLocalDocument(env, body, kind) {
  if (typeof env.DOCUMENT_API_TOKEN !== "string" || env.DOCUMENT_API_TOKEN.length < 32) {
    throw new RequestError(503, "ローカルの文書読み取りサービスを設定してください。");
  }
  let response;
  try {
    response = await fetch("http://127.0.0.1:8794/extract/" + kind, {
      method: "POST",
      body,
      headers: { authorization: "Bearer " + env.DOCUMENT_API_TOKEN },
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new RequestError(502, "ローカルの文書読み取りサービスに接続できませんでした。");
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 422) return null;
    if (response.status === 503 && kind === "one") {
      throw new RequestError(503, "OneNoteパーサーをビルドし、ローカルの文書読み取りサービスを確認してください。");
    }
    throw new RequestError(502, "ローカルの文書読み取りに失敗しました。");
  }
  const result = await response.json().catch(() => null);
  if (result === null) throw new RequestError(502, "文書の読み取り結果が不正です。");
  return result;
}
