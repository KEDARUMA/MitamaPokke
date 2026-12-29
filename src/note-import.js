import { appleNotesItems } from "./apple-notes-import.js";
import { evernoteItems } from "./evernote-import.js";
import { detectImportSources } from "./import-format.js";
import { keepItems } from "./keep-archive.js";
import { notionItems } from "./notion-import.js";
import { oneNoteItems } from "./onenote-import.js";
import { readBounded, RequestError } from "./originals.js";
import { indexStatus } from "./text-index.js";
import { semanticIndexStatus } from "./semantic-index.js";
import { scheduleSearchIndex } from "./search-index.js";
import { abortWebUpload, finishMultipartUpload, startMultipartUpload, writeWebUploadPart } from "./web-uploads.js";

// 元ファイルはR2にストリームで保存し、一定数のメモを処理するたびに位置を記録する。
const MAX_UPLOAD_BYTES = 256 * 1024 * 1024;
const NOTES_PER_REQUEST = 4;
const IMPORT_LEASE_MS = 5 * 60 * 1000;
// 途中終了した処理は、元の実行IDを持つ同じクライアントだけが再取得できる。
const RUN_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const IMPORT_JOB = /^\/api\/(?:keep\/)?imports\/([a-f0-9]{32})(\/(?:run|start|pause))?$/;
// 分割アップロードを取り込み履歴に結び付け、通常の資料としては登録しない。
const IMPORT_UPLOAD = /^\/api\/imports\/([a-f0-9]{32})\/upload(?:\/(\d+))?$/;
const SOURCES = new Map([
  ["google-keep", { items: keepItems, formats: { ".zip": "application/zip" } }],
  ["evernote", { items: evernoteItems, formats: { ".enex": "application/xml" } }],
  ["notion", { items: notionItems, formats: { ".zip": "application/zip" } }],
  ["apple-notes", { items: appleNotesItems, formats: {
    ".md": "text/markdown", ".markdown": "text/markdown", ".pdf": "application/pdf", ".zip": "application/zip",
  } }],
  ["onenote", { items: oneNoteItems, formats: { ".zip": "application/zip", ".one": "application/octet-stream" } }],
]);
// ZIPは中身から判定し、単体形式は対応する取り込み元が一つに決まる。
const AUTO_FORMATS = Object.assign({}, ...Array.from(SOURCES.values(), ({ formats }) => formats));

// 移行前のKeep ZIPには従来のR2キーを使い、どの履歴も保存済みの元ファイルを参照できる。
function importKey(job) {
  if (job.original_key) return job.original_key;
  if (job.source === "google-keep") return "keep-imports/" + job.id + ".zip";
  return "note-imports/" + job.id + "/original";
}

// 履歴には進捗の表示に必要な項目だけを返す。
function displayJob(row) {
  const review = row.source === "auto" && row.format_candidates !== null;
  return {
    id: row.id, fileName: row.file_name, source: row.source, state: review ? "needs_source" : row.state, total: row.total,
    background: Boolean(row.background_run), pausing: Boolean(row.background_pause), updatedAt: row.updated_at,
    processed: row.cursor, imported: row.imported, duplicates: row.duplicates, trashed: row.trashed, error: row.error,
    ...(review ? { candidates: JSON.parse(row.format_candidates) } : {}),
  };
}

// 通常送信と分割送信で同じファイル名・形式・容量の検証を行う。
function importFile(fileName, length, source) {
  const formats = source === "auto" ? AUTO_FORMATS : SOURCES.get(source)?.formats;
  if (!formats) throw new RequestError(400, "取り込み元のアプリを選んでください。");
  if (!Number.isSafeInteger(length) || length < 1) {
    throw new RequestError(400, "エクスポートファイルを選択してアップロードしてください。");
  }
  if (length > MAX_UPLOAD_BYTES) throw new RequestError(413, "エクスポートファイルは256 MiBまで登録できます。");
  const extensions = Object.keys(formats);
  if (typeof fileName !== "string" || !fileName) throw new RequestError(400, "エクスポートファイルの名前を読み取れません。");
  const extension = extensions.find((value) => fileName.toLowerCase().endsWith(value));
  if (!extension) {
    throw new RequestError(400, extensions.join("・") + "形式のエクスポートファイルを選択してください。");
  }
  fileName = (fileName.slice(0, -extension.length).slice(0, 196) + extension)
    .replace(/[\u0000-\u001f\u007f/\\]/g, "_").toWellFormed();
  if (source === "auto" && extension !== ".zip") {
    source = Array.from(SOURCES).find(([, format]) => format.formats[extension])[0];
  }
  return { fileName, source, contentType: formats[extension] };
}

// 受信前に履歴を作り、保存完了直後に通信が切れても元ファイルを探せるようにする。
async function createImportJob(env, fileName, source, multipart = false) {
  const id = crypto.randomUUID().replaceAll("-", "");
  const time = Date.now();
  const originalKey = multipart || source === "auto" ? "note-imports/" + id + "/original" : null;
  return env.DB.prepare(`
    INSERT INTO note_imports (id, file_name, source, state, created_at, updated_at, original_key)
    VALUES (?, ?, ?, 'uploading', ?, ?, ?) RETURNING *
  `).bind(id, fileName, source, time, time, originalKey).first();
}

// R2での受信が終わった履歴だけを取り込み待ちに進める。
async function markImportReceived(env, id) {
  const row = await env.DB.prepare(`
    UPDATE note_imports SET state = 'queued', updated_at = ?, error = NULL
    WHERE id = ? AND state = 'uploading' RETURNING *
  `).bind(Date.now(), id).first();
  return displayJob(row ?? await env.DB.prepare("SELECT * FROM note_imports WHERE id = ?").bind(id).first());
}

// 従来の一括送信用APIも維持する。
async function uploadImport(request, env, source) {
  if (!request.body) throw new RequestError(400, "エクスポートファイルを選択してアップロードしてください。");
  const length = Number(request.headers.get("content-length"));
  let fileName;
  try {
    const formats = source === "auto" ? AUTO_FORMATS : SOURCES.get(source)?.formats;
    fileName = decodeURIComponent(request.headers.get("x-file-name") ?? "Export" + Object.keys(formats ?? {})[0]);
  } catch {
    throw new RequestError(400, "エクスポートファイルの名前を読み取れません。");
  }
  const file = importFile(fileName, length, source);
  const job = await createImportJob(env, file.fileName, file.source);
  const stream = new FixedLengthStream(length);
  try {
    await Promise.all([
      request.body.pipeTo(stream.writable),
      env.ORIGINALS.put(importKey(job), stream.readable, { httpMetadata: { contentType: file.contentType } }),
    ]);
  } catch {
    throw new RequestError(503, "元ファイルの保存を完了できませんでした。取り込み履歴で保存状態を確認してください。");
  }
  return markImportReceived(env, job.id);
}

// 受信に失敗した履歴には、同じファイルを選び直す理由を残す。
async function markImportUploadFailed(env, id) {
  await env.DB.prepare(`
    UPDATE note_imports SET error = ?, updated_at = ? WHERE id = ? AND state = 'uploading'
  `).bind("ファイルを受信できませんでした。ファイルを選び直してください。", Date.now(), id).run();
}

// ブラウザーからは容量の小さなパートで受け付ける。
async function startImportUpload(request, env) {
  let input;
  try {
    input = JSON.parse(new TextDecoder().decode(await readBounded(request.body, 4096)));
  } catch {
    throw new RequestError(400, "ファイル名と容量を確認してください。");
  }
  const file = importFile(input?.fileName, input?.size, "auto");
  const job = await createImportJob(env, file.fileName, file.source, true);
  try {
    const partSize = await startMultipartUpload(env, importKey(job), input.size, { webUpload: "1" },
      { contentType: file.contentType });
    return { id: job.id, partSize };
  } catch {
    await markImportUploadFailed(env, job.id);
    throw new RequestError(503, "ファイルの送信を開始できませんでした。");
  }
}

// 索引が成功した項目だけで処理位置を進める。失敗時には同じ原本を再利用する。
async function indexImportedOriginal(env, object) {
  const tasks = [];
  const context = { waitUntil: (task) => tasks.push(task) };
  await scheduleSearchIndex(env, context, object);
  await Promise.all(tasks);
  const states = await Promise.all([indexStatus(env, object.key), semanticIndexStatus(env, object.key)]);
  if (states.some((state) => !["indexed", "skipped", "disabled"].includes(state))) {
    throw new RequestError(503, "索引化を完了できていません。保存済みの元ファイルから再開できます。");
  }
}

// 確認待ちのZIPだけ、保存済みの元ファイルを使って形式を確定できる。
async function chooseSource(env, row, source) {
  if (!SOURCES.get(source)?.formats[".zip"]) throw new RequestError(400, "ZIPに対応する取り込み元を選んでください。");
  if (row.source === source) return row;
  if (row.source !== "auto" || row.format_candidates === null) {
    throw new RequestError(409, "この取り込みの形式は変更できません。");
  }
  const candidates = JSON.parse(row.format_candidates);
  if (candidates.length && !candidates.includes(source)) {
    throw new RequestError(400, "このZIPで確認できた形式から取り込み元を選んでください。");
  }
  const chosen = await env.DB.prepare(`
    UPDATE note_imports SET source = ?, error = NULL, updated_at = ?
    WHERE id = ? AND source = 'auto' AND state = 'queued' AND format_candidates IS NOT NULL AND cursor = 0
    RETURNING *
  `).bind(source, Date.now(), row.id).first();
  if (!chosen) throw new RequestError(409, "取り込みの状態が変わりました。履歴を開き直してください。");
  return chosen;
}

// 同じ履歴を並行して進めない。期限切れの処理は保存済みの位置から引き継ぐ。
async function runImport(env, id, keepOnly, selectedSource, { token, previousRun = null, background = null }) {
  let current = await env.DB.prepare("SELECT * FROM note_imports WHERE id = ?").bind(id).first();
  if (!current || (keepOnly && current.source !== "google-keep")) {
    throw new RequestError(404, "取り込み履歴が見つかりません。");
  }
  if (selectedSource) current = await chooseSource(env, current, selectedSource);
  if (current.source === "auto" && current.format_candidates !== null) return displayJob(current);
  if (current.state === "complete") return displayJob(current);
  const object = await env.ORIGINALS.head(importKey(current));
  if (!object) throw new RequestError(409, "元ファイルがまだ保存されていません。アップロードの完了を確認してください。");
  if (!RUN_ID.test(token) || (previousRun !== null && (!RUN_ID.test(previousRun) || previousRun === token))) {
    throw new RequestError(400, "取り込みの実行IDを確認してください。");
  }
  const batchSize = previousRun || background ? 1 : NOTES_PER_REQUEST;
  const now = Date.now();
  const job = await env.DB.prepare(`
    UPDATE note_imports SET state = 'processing', updated_at = ?, run_token = ?, error = NULL
    WHERE id = ? AND background_run IS ? AND background_pause = 0
      AND (source <> 'auto' OR format_candidates IS NULL) AND (state IN ('uploading', 'queued', 'failed')
      OR (state = 'processing' AND (updated_at <= ? OR run_token = ?))) RETURNING *
  `).bind(now, token, id, background, now - IMPORT_LEASE_MS, previousRun).first();
  if (!job) {
    const latest = await env.DB.prepare("SELECT * FROM note_imports WHERE id = ?").bind(id).first();
    return displayJob(latest);
  }
  try {
    if (job.source === "auto") {
      const candidates = await detectImportSources(env, object, job);
      if (candidates.length !== 1) {
        const message = candidates.length
          ? "複数の書き出し形式が見つかりました。取り込む形式を選んでください。"
          : "書き出し元を特定できませんでした。取り込む形式を選んでください。";
        const review = await env.DB.prepare(`
          UPDATE note_imports SET format_candidates = ?, state = 'queued', run_token = NULL, background_run = NULL, error = ?, updated_at = ?
          WHERE id = ? AND run_token = ? RETURNING *
        `).bind(JSON.stringify(candidates), message, Date.now(), id, token).first();
        return displayJob(review ?? await env.DB.prepare("SELECT * FROM note_imports WHERE id = ?").bind(id).first());
      }
      const detected = await env.DB.prepare(`
        UPDATE note_imports SET source = ? WHERE id = ? AND run_token = ? RETURNING source
      `).bind(candidates[0], id, token).first();
      if (!detected) {
        return displayJob(await env.DB.prepare("SELECT * FROM note_imports WHERE id = ?").bind(id).first());
      }
      job.source = detected.source;
    }
    const items = SOURCES.get(job.source).items(env, object, job);
    const end = job.cursor + batchSize;
    let state = "complete";
    for await (const item of items) {
      if (job.cursor >= end) {
        state = "queued";
        break;
      }
      const note = await item.save();
      if (note) {
        await indexImportedOriginal(env, note.original);
        for (const { id: attachmentId } of note.attachments) {
          const attachment = await env.ORIGINALS.head(attachmentId);
          if (!attachment) throw new Error("添付の保存を確認できません。");
          await indexImportedOriginal(env, attachment);
        }
        if (note.duplicate) job.duplicates += 1;
        else job.imported += 1;
      } else {
        job.trashed += 1;
      }
      job.cursor += 1;
      job.total = item.total ?? job.total;
      job.byte_offset = item.byteOffset ?? job.byte_offset;
      const progress = await env.DB.prepare(`
        UPDATE note_imports SET cursor = ?, imported = ?, duplicates = ?, trashed = ?,
          total = ?, byte_offset = ?, updated_at = ? WHERE id = ? AND run_token = ?
      `).bind(job.cursor, job.imported, job.duplicates, job.trashed,
        job.total, job.byte_offset, Date.now(), id, token).run();
      if (!progress.meta.changes) break;
    }
    if (state === "complete") {
      if (!job.cursor) throw new RequestError(422, "取り込み対象のノートが見つかりません。");
      await env.DB.prepare("UPDATE note_imports SET total = cursor WHERE id = ? AND run_token = ?").bind(id, token).run();
    }
    await finishImport(env, id, token, state, null);
  } catch (error) {
    const message = error instanceof RequestError ? error.message : "処理が中断しました。保存済みの元ファイルから再開できます。";
    await finishImport(env, id, token, "failed", message);
  }
  const latest = await env.DB.prepare("SELECT * FROM note_imports WHERE id = ?").bind(id).first();
  return displayJob(latest);
}

// 自分が取得した実行権だけを解放する。
function finishImport(env, id, token, state, error) {
  return env.DB.prepare(`
    UPDATE note_imports SET state = ?, error = ?, updated_at = ?, run_token = NULL,
      background_run = CASE WHEN ? = 'queued' AND background_pause = 0 THEN background_run ELSE NULL END,
      background_pause = 0
    WHERE id = ? AND run_token = ?
  `).bind(state, error, Date.now(), state, id, token).run();
}

// 受信済みのファイルだけをキューに登録し、再開時には履歴の位置から処理する。
async function startImportInBackground(env, id, source, context) {
  if (!env.IMPORT_QUEUE) throw new RequestError(503, "取り込み用のキューが設定されていません。");
  let current = await env.DB.prepare("SELECT * FROM note_imports WHERE id = ?").bind(id).first();
  if (!current) throw new RequestError(404, "取り込み履歴が見つかりません。");
  if (source) current = await chooseSource(env, current, source);
  if (current.background_run || current.state === "complete"
      || (current.source === "auto" && current.format_candidates !== null)) return displayJob(current);
  if (!await env.ORIGINALS.head(importKey(current))) {
    throw new RequestError(409, "元ファイルがまだ保存されていません。");
  }
  const task = (async () => {
    const background = crypto.randomUUID();
    const now = Date.now();
    const job = await env.DB.prepare(`
      UPDATE note_imports SET background_run = ?, state = 'queued', updated_at = ?, error = NULL, run_token = NULL
      WHERE id = ? AND background_run IS NULL AND state <> 'complete'
        AND (state <> 'processing' OR updated_at <= ?)
        AND (source <> 'auto' OR format_candidates IS NULL) RETURNING *
    `).bind(background, now, id, now - IMPORT_LEASE_MS).first();
    if (!job) return displayJob(await env.DB.prepare("SELECT * FROM note_imports WHERE id = ?").bind(id).first());
    try {
      await env.IMPORT_QUEUE.send({ id, background });
    } catch {
      await stopBackgroundImport(env, id, background, "取り込みをキューに登録できませんでした。");
    }
    return displayJob(await env.DB.prepare("SELECT * FROM note_imports WHERE id = ?").bind(id).first());
  })();
  context?.waitUntil(task);
  return task;
}

// 失敗を履歴に残す。別の再開操作で作られた実行には触れない。
function stopBackgroundImport(env, id, background, error) {
  return env.DB.prepare(`
    UPDATE note_imports SET state = 'failed', error = ?, background_run = NULL, run_token = NULL, updated_at = ?
    WHERE id = ? AND background_run = ? AND (state <> 'processing' OR updated_at <= ?)
  `).bind(error, Date.now(), id, background, Date.now() - IMPORT_LEASE_MS).run();
}

// 1件ずつ独立した呼び出しで処理し、ブラウザーが閉じても次の処理へ進む。
export async function consumeImportQueue(batch, env) {
  for (const message of batch.messages) {
    const { id, background } = message.body;
    const job = await env.DB.prepare("SELECT * FROM note_imports WHERE id = ?").bind(id).first();
    if (job?.background_run !== background) continue;
    if (job.state === "processing" && Date.now() - job.updated_at < IMPORT_LEASE_MS) {
      message.retry({ delaySeconds: 60 });
      continue;
    }
    if (job.background_pause) {
      await env.DB.prepare(`
        UPDATE note_imports SET state = 'queued', background_run = NULL, background_pause = 0, run_token = NULL
        WHERE id = ? AND background_run = ? AND background_pause = 1 AND updated_at <= ?
      `).bind(id, background, Date.now() - IMPORT_LEASE_MS).run();
      continue;
    }
    if (message.attempts >= 8) {
      await stopBackgroundImport(env, id, background, "Cloudflareで取り込みの実行が繰り返し中断されました。");
      continue;
    }
    const result = await runImport(env, id, false, null, { token: crypto.randomUUID(), background });
    // 同じ実行が有効な場合だけ次のメッセージを送る。
    const next = await env.DB.prepare("SELECT background_run FROM note_imports WHERE id = ?").bind(id).first();
    if (next?.background_run !== background) continue;
    if (result.state === "processing") message.retry({ delaySeconds: 60 });
    else if (result.state === "queued") await env.IMPORT_QUEUE.send({ id, background });
  }
}

// キュー通知が途切れた履歴を定期処理から復旧する。
export async function recoverBackgroundImports(env) {
  if (!env.IMPORT_QUEUE) return;
  const { results } = await env.DB.prepare(`
    SELECT id, background_run FROM note_imports
    WHERE background_run IS NOT NULL AND updated_at <= ? ORDER BY updated_at LIMIT 1
  `).bind(Date.now() - 15 * 60 * 1000).all();
  for (const { id, background_run: background } of results) await env.IMPORT_QUEUE.send({ id, background });
}

// 既存のKeep用APIを維持し、新しい取り込み画面には全形式の履歴を返す。
export async function handleNoteImport(request, env, url, context) {
  const headers = { "cache-control": "no-store" };
  const keepOnly = url.pathname.startsWith("/api/keep/");
  if (url.pathname === "/api/imports/uploads" && request.method === "POST") {
    return Response.json(await startImportUpload(request, env), { status: 201, headers });
  }
  const upload = IMPORT_UPLOAD.exec(url.pathname);
  if (upload) {
    const [, id, part] = upload;
    const row = await env.DB.prepare("SELECT * FROM note_imports WHERE id = ?").bind(id).first();
    if (!row?.original_key) throw new RequestError(404, "インポートの送信先が見つかりません。");
    const key = importKey(row);
    if (request.method === "PUT" && part && row.state === "uploading" && !row.error) {
      return Response.json(await writeWebUploadPart(request, env, key, Number(part)), { headers });
    }
    if (request.method === "POST" && !part) {
      const background = request.headers.get("x-import-background") === "1";
      const finalize = (async () => {
        await finishMultipartUpload(request, env, key);
        const received = await markImportReceived(env, id);
        return background ? startImportInBackground(env, received.id, null, context) : received;
      })();
      if (background) context?.waitUntil(finalize.catch(() => {}));
      return Response.json(await finalize, { headers });
    }
    if (request.method === "DELETE" && !part) {
      await abortWebUpload(env, key);
      if (!await env.ORIGINALS.head(key)) await markImportUploadFailed(env, id);
      return new Response(null, { status: 204, headers });
    }
    return new Response(null, { status: 405, headers });
  }
  if (url.pathname === "/api/imports" || url.pathname === "/api/keep/imports") {
    if (request.method === "POST") {
      const source = keepOnly ? "google-keep" : request.headers.get("x-import-format") ?? "auto";
      return Response.json(await uploadImport(request, env, source), { status: 201, headers });
    }
    if (request.method === "GET") {
      const { results } = await env.DB.prepare(`
        SELECT * FROM note_imports WHERE (? = 0 OR source = 'google-keep') ORDER BY background_run IS NOT NULL DESC, created_at DESC, id LIMIT 50
      `).bind(Number(keepOnly)).all();
      return Response.json({ imports: results.map(displayJob) }, { headers });
    }
  }
  const route = IMPORT_JOB.exec(url.pathname);
  if (route && request.method === "POST") {
    const [, id, action] = route;
    const selectedSource = keepOnly ? null : request.headers.get("x-import-format");
    if (action === "/run") {
      const token = request.headers.get("x-import-run-id") ?? crypto.randomUUID();
      const previousRun = request.headers.get("x-import-retry-run");
      return Response.json(await runImport(env, id, keepOnly, selectedSource, { token, previousRun }), { headers });
    }
    if (!keepOnly && action === "/start") {
      return Response.json(await startImportInBackground(env, id, selectedSource, context), { headers });
    }
    if (!keepOnly && action === "/pause") {
      await env.DB.prepare(`
        UPDATE note_imports SET
          background_run = CASE WHEN state = 'processing' THEN background_run ELSE NULL END,
          background_pause = CASE WHEN state = 'processing' THEN 1 ELSE 0 END
        WHERE id = ? AND background_run IS NOT NULL
      `).bind(id).run();
      const job = await env.DB.prepare("SELECT * FROM note_imports WHERE id = ?").bind(id).first();
      if (!job) throw new RequestError(404, "取り込み履歴が見つかりません。");
      return Response.json(displayJob(job), { headers });
    }
  }
  if (route && !route[2] && request.method === "GET") {
    const job = await env.DB.prepare("SELECT * FROM note_imports WHERE id = ?").bind(route[1]).first();
    if (!job || (keepOnly && job.source !== "google-keep")) throw new RequestError(404, "取り込み履歴が見つかりません。");
    return Response.json(displayJob(job), { headers });
  }
  return new Response(null, { status: 404 });
}
