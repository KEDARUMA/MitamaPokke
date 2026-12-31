import { authenticationPage } from "./auth-page.js";
import { translate } from "./web/messages.js";
import { composeSharedNoteBody, documentView, NOTE_MIME_TYPES } from "./document-view.js";
import { parseNoteLabels } from "./note-labels.js";
import { describeOriginal, originalId, readBounded, RequestError } from "./originals.js";

// 共有の受け渡しは、30分だけ有効な一件専用の識別子で行う。
import { shareComposerPath, shareComposerResumeKey } from "./share-composer-link.js";
export { shareComposerPath };
const draftPrefix = "share-note-drafts/";
const draftLifetime = 30 * 60_000;
const noteLimit = 128 * 1024;

// ショートカットで受け取ったURLまたは添付の情報を、登録前に保管する。
export async function createShareDraft(env, origin, shared, attachmentIds = []) {
  const attachments = await Promise.all(attachmentIds.map(async (id) => {
    const object = await env.ORIGINALS.head(id);
    if (object?.customMetadata.noteAttachment !== "staged") throw new RequestError(400, "添付のアップロードが完了していません。");
    return { id, name: object.customMetadata.attachmentName };
  }));
  if (new TextEncoder().encode(shared).byteLength > noteLimit) throw new RequestError(413, "共有する文章は128 KiBまでです。");
  const id = await originalId();
  await env.ORIGINALS.put(draftPrefix + id, JSON.stringify({ shared, attachments, expiresAt: Date.now() + draftLifetime }));
  return { id, url: new URL(shareComposerPath + "#" + id, origin).href };
}

// 期限切れの下書き情報だけを定期的に片付ける。
export async function expireShareDrafts(env, scheduledTime) {
  if (scheduledTime % 3_600_000 !== 0) return;
  const cutoff = Date.now() - draftLifetime;
  let cursor;
  do {
    const page = await env.ORIGINALS.list({ prefix: draftPrefix, cursor, limit: 1000 });
    const keys = page.objects.filter(({ uploaded }) => uploaded.getTime() < cutoff).map(({ key }) => key);
    if (keys.length) await env.ORIGINALS.delete(keys);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

// ログインが必要なときだけ案内を表示し、共有先を同じタブに保つ。
export function shareComposerPage(ownerLogin, locale = "en") {
  const response = authenticationPage("共有メモ", `
    <p role="status">${translate(locale, ownerLogin ? "共有メモを開くにはログインしてください。" : "MITAMA POKKEにログインしてから共有メニューを開き直してください。")}</p>
    ${ownerLogin ? `<p class="auth-account-hint"><a id="share-note-login" href="/login?share=1">${translate(locale, "ログイン")}</a></p>` : ""}
  `, { locale, script: ownerLogin ? `
    const ticket = location.hash.slice(1);
    if (/^[a-f0-9]{32}$/.test(ticket)) {
      try {
        const key = ${JSON.stringify(shareComposerResumeKey)};
        const pending = JSON.parse(sessionStorage.getItem(key));
        if (pending?.ticket !== ticket) sessionStorage.setItem(key, JSON.stringify({ ticket }));
      } catch {
        document.getElementById("share-note-login").target = "_blank";
      }
    }
  ` : "" });
  response.headers.set("referrer-policy", "no-referrer");
  return response;
}

// 保存前に検査し、入力エラーで下書きが使えなくなることを防ぐ。
function shareDraftFields(draft, data) {
  if (typeof data.text !== "string" || typeof data.labels !== "string") throw new RequestError(400, "本文とラベルを確認してください。");
  const format = data.format ?? "text";
  if (typeof format !== "string" || !Object.hasOwn(NOTE_MIME_TYPES, format)) {
    throw new RequestError(400, "メモ本文の形式を確認してください。");
  }
  try {
    parseNoteLabels(data.labels);
  } catch (error) {
    throw new RequestError(400, error.message);
  }
  const content = composeSharedNoteBody(data.text, draft.shared, format);
  if (new TextEncoder().encode(content).byteLength > noteLimit) throw new RequestError(413, "メモ本文は128 KiBまでです。");
  const originalIds = draft.attachments.map(({ id }) => id);
  const requested = data.attachmentIds === undefined ? originalIds : data.attachmentIds;
  if (!Array.isArray(requested) || requested.length > originalIds.length
    || new Set(requested).size !== requested.length || requested.some((id) => !originalIds.includes(id))) {
    throw new RequestError(400, "共有メモの添付を確認してください。");
  }
  const attachmentIds = originalIds.filter((id) => requested.includes(id));
  if (!attachmentIds.length && !draft.shared && !documentView(content, format).text) {
    throw new RequestError(400, "本文を入力してください。");
  }
  return { content, labels: data.labels, format, attachmentIds };
}

// ログイン済みの共有下書きから、既存の添付プレビューで使う期限付きリンクを返す。
async function readShareAttachments(env, url, attachments) {
  return Promise.all(attachments.map(async ({ id, name }) => {
    const object = await env.ORIGINALS.head(id);
    if (object?.customMetadata.noteAttachment !== "staged") throw new RequestError(404, "共有した添付が見つかりません。");
    return { ...await describeOriginal(env, url, object), fileName: name };
  }));
}

// 共有を作った端末だけが持つ識別子に対し、読み取り・保存・取消を受け付ける。
export async function handleShareComposer(request, env, url, saveNote) {
  if (request.headers.get("origin") !== url.origin) throw new RequestError(403, "共有メニューから開き直してください。");
  const bytes = await readBounded(request.body, 1024 ** 2);
  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new RequestError(400, "共有メモの入力を読み取れませんでした。");
  }
  const ticket = data?.ticket;
  const object = typeof ticket === "string" && /^[a-f0-9]{32}$/.test(ticket) && await env.ORIGINALS.get(draftPrefix + ticket);
  const draft = object && await object.json();
  if (!draft || draft.expiresAt <= Date.now()) throw new RequestError(404, "共有内容の有効期限が切れています。共有メニューから開き直してください。");
  const headers = { "cache-control": "no-store" };
  if (draft.savedId) return Response.json({ url: "/" }, { headers });
  if (data.action === "read") {
    return Response.json({
      shared: draft.shared,
      files: draft.attachments.map(({ name }) => name),
      attachments: await readShareAttachments(env, url, draft.attachments),
    }, { headers });
  }
  const onlyIf = { etagMatches: object.etag };
  if (data.action === "cancel") {
    const cancelled = !draft.pending && await env.ORIGINALS.put(object.key, JSON.stringify({ expiresAt: 0 }), { onlyIf });
    if (!cancelled) throw new RequestError(409, "共有メモを保存中です。しばらくしてから開き直してください。");
    return Response.json({ url: "/" }, { headers });
  }
  if (data.action !== "save") throw new RequestError(400, "共有メモの操作を確認してください。");
  const fields = shareDraftFields(draft, data);
  const pendingAttachments = draft.pending?.attachmentIds ?? draft.attachments.map(({ id }) => id);
  if (draft.pending && (draft.pending.content !== fields.content || draft.pending.labels !== fields.labels
    || (draft.pending.format ?? "text") !== fields.format
    || pendingAttachments.length !== fields.attachmentIds.length
    || pendingAttachments.some((id, i) => id !== fields.attachmentIds[i]))) {
    throw new RequestError(409, "先に入力した内容で保存中です。しばらくしてから開き直してください。");
  }
  const claimed = draft.pending ? object : await env.ORIGINALS.put(object.key, JSON.stringify({ ...draft, pending: fields }), { onlyIf });
  if (!claimed) throw new RequestError(409, "共有メモの状態が変わりました。もう一度保存してください。");
  const savedId = await saveNote(fields.content, fields.attachmentIds, fields.labels, fields.format);
  await env.ORIGINALS.put(object.key, JSON.stringify({ expiresAt: draft.expiresAt, savedId }), { onlyIf: { etagMatches: claimed.etag } });
  return Response.json({ url: "/" }, { headers });
}
