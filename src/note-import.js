import { appleNotesItems } from "./apple-notes-import.js";
import { evernoteItems } from "./evernote-import.js";
import { detectImportSources } from "./import-format.js";
import { keepItems } from "./keep-archive.js";
import { notionItems } from "./notion-import.js";
import { oneNoteItems } from "./onenote-import.js";
import { RequestError } from "./originals.js";
import { indexStatus, scheduleIndex } from "./text-index.js";
import { scheduleSemanticIndex, semanticIndexStatus } from "./semantic-index.js";

// 元ファイルはR2にストリームで保存し、一定数のメモを処理するたびに位置を記録する。
const MAX_UPLOAD_BYTES = 256 * 1024 * 1024;
const NOTES_PER_REQUEST = 4;
const IMPORT_LEASE_MS = 5 * 60 * 1000;
const IMPORT_RUN = /^\/api\/(?:keep\/)?imports\/([a-f0-9]{32})\/run$/;
const AUTO_FORMAT = { formats: { ".zip": "application/zip" } };
const SOURCES = new Map([
  ["google-keep", { items: keepItems, formats: { ".zip": "application/zip" } }],
  ["evernote", { items: evernoteItems, formats: { ".enex": "application/xml" } }],
  ["notion", { items: notionItems, formats: { ".zip": "application/zip" } }],
  ["apple-notes", { items: appleNotesItems, formats: {
    ".md": "text/markdown", ".markdown": "text/markdown", ".pdf": "application/pdf", ".zip": "application/zip",
  } }],
  ["onenote", { items: oneNoteItems, formats: { ".zip": "application/zip", ".one": "application/octet-stream" } }],
]);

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
    processed: row.cursor, imported: row.imported, duplicates: row.duplicates, trashed: row.trashed, error: row.error,
    ...(review ? { candidates: JSON.parse(row.format_candidates) } : {}),
  };
}

// 受信前に履歴を作り、保存完了直後に通信が切れても元ファイルを探せるようにする。
async function uploadImport(request, env, source) {
  const format = source === "auto" ? AUTO_FORMAT : SOURCES.get(source);
  if (!format) throw new RequestError(400, "取り込み元のアプリを選んでください。");
  const length = Number(request.headers.get("content-length"));
  if (!request.body || !Number.isSafeInteger(length) || length < 1) {
    throw new RequestError(400, "エクスポートファイルを選択してアップロードしてください。");
  }
  if (length > MAX_UPLOAD_BYTES) throw new RequestError(413, "エクスポートファイルは256 MiBまで登録できます。");
  let fileName;
  const extensions = Object.keys(format.formats);
  try {
    fileName = decodeURIComponent(request.headers.get("x-file-name") ?? "Export" + extensions[0]);
  } catch {
    throw new RequestError(400, "エクスポートファイルの名前を読み取れません。");
  }
  const extension = extensions.find((value) => fileName.toLowerCase().endsWith(value));
  if (!extension) {
    throw new RequestError(400, extensions.join("・") + "形式のエクスポートファイルを選択してください。");
  }
  fileName = (fileName.slice(0, -extension.length).slice(0, 196) + extension)
    .replace(/[\u0000-\u001f\u007f/\\]/g, "_").toWellFormed();
  const id = crypto.randomUUID().replaceAll("-", "");
  const time = Date.now();
  const originalKey = source === "auto" ? "note-imports/" + id + "/original" : null;
  const job = await env.DB.prepare(`
    INSERT INTO note_imports (id, file_name, source, state, created_at, updated_at, original_key)
    VALUES (?, ?, ?, 'uploading', ?, ?, ?) RETURNING *
  `).bind(id, fileName, source, time, time, originalKey).first();
  const stream = new FixedLengthStream(length);
  try {
    await Promise.all([
      request.body.pipeTo(stream.writable),
      env.ORIGINALS.put(importKey(job), stream.readable, { httpMetadata: { contentType: format.formats[extension] } }),
    ]);
  } catch {
    throw new RequestError(503, "元ファイルの保存を完了できませんでした。取り込み履歴で保存状態を確認してください。");
  }
  await env.DB.prepare("UPDATE note_imports SET state = 'queued', updated_at = ? WHERE id = ? AND state = 'uploading'")
    .bind(Date.now(), id).run();
  return displayJob({ ...job, state: "queued" });
}

// 索引が成功した項目だけで処理位置を進める。失敗時には同じ原本を再利用する。
async function indexImportedOriginal(env, object) {
  const tasks = [];
  const context = { waitUntil: (task) => tasks.push(task) };
  await Promise.all([scheduleIndex(env, context, object.key), scheduleSemanticIndex(env, context, object)]);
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
async function runImport(env, id, keepOnly, selectedSource) {
  let current = await env.DB.prepare("SELECT * FROM note_imports WHERE id = ?").bind(id).first();
  if (!current || (keepOnly && current.source !== "google-keep")) {
    throw new RequestError(404, "取り込み履歴が見つかりません。");
  }
  if (selectedSource) current = await chooseSource(env, current, selectedSource);
  if (current.source === "auto" && current.format_candidates !== null) return displayJob(current);
  if (current.state === "complete") return displayJob(current);
  const object = await env.ORIGINALS.head(importKey(current));
  if (!object) throw new RequestError(409, "元ファイルがまだ保存されていません。アップロードの完了を確認してください。");
  const token = crypto.randomUUID();
  const now = Date.now();
  const job = await env.DB.prepare(`
    UPDATE note_imports SET state = 'processing', updated_at = ?, run_token = ?, error = NULL
    WHERE id = ? AND (source <> 'auto' OR format_candidates IS NULL) AND (state IN ('uploading', 'queued', 'failed')
      OR (state = 'processing' AND updated_at <= ?)) RETURNING *
  `).bind(now, token, id, now - IMPORT_LEASE_MS).first();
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
          UPDATE note_imports SET format_candidates = ?, state = 'queued', run_token = NULL, error = ?, updated_at = ?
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
    const end = job.cursor + NOTES_PER_REQUEST;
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
    UPDATE note_imports SET state = ?, error = ?, updated_at = ?, run_token = NULL
    WHERE id = ? AND run_token = ?
  `).bind(state, error, Date.now(), id, token).run();
}

// 既存のKeep用APIを維持し、新しい取り込み画面には全形式の履歴を返す。
export async function handleNoteImport(request, env, url) {
  const headers = { "cache-control": "no-store" };
  const keepOnly = url.pathname.startsWith("/api/keep/");
  if (url.pathname === "/api/imports" || url.pathname === "/api/keep/imports") {
    if (request.method === "POST") {
      const source = keepOnly ? "google-keep" : request.headers.get("x-import-format") ?? "auto";
      return Response.json(await uploadImport(request, env, source), { status: 201, headers });
    }
    if (request.method === "GET") {
      const { results } = await env.DB.prepare(`
        SELECT * FROM note_imports WHERE (? = 0 OR source = 'google-keep') ORDER BY created_at DESC, id LIMIT 50
      `).bind(Number(keepOnly)).all();
      return Response.json({ imports: results.map(displayJob) }, { headers });
    }
  }
  const route = IMPORT_RUN.exec(url.pathname);
  if (route && request.method === "POST") {
    const selectedSource = keepOnly ? null : request.headers.get("x-import-format");
    return Response.json(await runImport(env, route[1], keepOnly, selectedSource), { headers });
  }
  return new Response(null, { status: 404 });
}
