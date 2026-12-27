import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { build } from "esbuild";
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js/index-native.js";

// テスト専用の固定値。実サービスでは別々のランダム値を使う。
const token = "test-token-unused-outside-miniflare-001";
const signingKey = "test-key-unused-outside-miniflare-0002";
const auth = { authorization: "Bearer " + token };

// 形式の解析に依存せず、バイト列をそのまま保存することを検証する。
const files = [
  ["計画.txt", "text/plain"],
  ["board.png", "image/png"],
  ["meeting.wav", "audio/wav"],
  ["demo.mp4", "video/mp4"],
  ["brief.pdf", "application/pdf"],
  ["budget.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
];

const base = "https://mitamapokke.test";
const downloads = new Map();
let outgoingRequests = 0;
// 本番と同じ方法で依存ライブラリとHTMLをまとめてテストに渡す。
const workerBundle = await build({
  entryPoints: ["src/index.js"], bundle: true, write: false, format: "esm", platform: "browser",
  loader: { ".html": "text", ".txt": "text" },
});
const workerOptions = {
  modules: [
    { type: "ESModule", path: "./src/index.js", contents: workerBundle.outputFiles[0].text },
  ],
  compatibilityDate: "2026-12-22",
  r2Buckets: ["ORIGINALS"],
  d1Databases: ["DB"],
  bindings: { POC_API_TOKEN: token, DOWNLOAD_SIGNING_KEY: signingKey },
  outboundService(request) {
    outgoingRequests += 1;
    const url = new URL(request.url);
    if (url.pathname === "/redirect") return Response.redirect("https://example.test/elsewhere");
    const bytes = downloads.get(url.pathname);
    return bytes ? new Response(bytes) : new Response(null, { status: 404 });
  },
};
const runtime = new Miniflare(convertV4MiniflareOptions(workerOptions));

// ローカルの各テスト環境に本体と同じマイグレーションを適用する。
async function migrate(worker) {
  const db = await worker.getD1Database("DB");
  for (const file of [
    "0001_original_index.sql", "0002_semantic_index.sql",
    "0003_semantic_modality.sql", "0004_semantic_timestamps.sql",
    "0005_semantic_document_location.sql",
    "0006_keep_imports.sql",
    "0007_note_imports.sql",
    "0008_original_text_pages.sql",
    "0009_import_source_detection.sql", "0010_note_attachments.sql", "0011_library.sql", "0012_note_edits.sql",
  ]) {
    const sql = await readFile(new URL("../migrations/" + file, import.meta.url), "utf8");
    const statements = sql.split(";").map((statement) => statement.trim()).filter(Boolean);
    await db.batch(statements.map((statement) => db.prepare(statement)));
  }
}

before(() => migrate(runtime));

after(() => runtime.dispose());

// Sitesから送られるJSON-RPCをローカルで再現する。
async function rpc(method, params, headers = auth) {
  return runtime.dispatchFetch(base + "/mcp", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

// 非同期の索引処理が完了するまでローカルAPIで状態を確認する。
async function waitForIndex(id, expected) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const response = await runtime.dispatchFetch(base + "/api/files/" + id + "/index", { headers: auth });
    assert.equal(response.status, 200);
    const result = await response.json();
    if (result.indexStatus === expected) return;
    assert.ok(["pending", "processing"].includes(result.indexStatus), JSON.stringify(result));
    await delay(20);
  }
  assert.fail("索引処理が完了しませんでした。");
}

test("Web認証を保護し、ローカルプレビューの指定オリジンではログインを省略する", async (t) => {
  const webToken = "test-web-token-unused-outside-miniflare";
  const webAuth = { authorization: "Bearer " + webToken };
  const mobile = "https://192.168.0.26:8787";
  const worker = new Miniflare(convertV4MiniflareOptions({
    ...workerOptions,
    bindings: {
      ...workerOptions.bindings, WEB_UI_TOKEN: webToken,
      LOCAL_WEB_PREVIEW: "1", LOCAL_WEB_PREVIEW_ORIGIN: mobile,
    },
  }));
  t.after(() => worker.dispose());
  await migrate(worker);

  const page = await worker.dispatchFetch(base + "/");
  const html = await page.text();
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.match(html, /data-require-token="true"/);
  assert.match(html, /id="app" hidden/);
  assert.match(html, /nonce="[^"]+" type="module" src="\/ui\.js"/);
  assert.match(html, /href="\/ui\.css"/);
  assert.equal(html.includes(webToken), false);
  const script = await worker.dispatchFetch(base + "/ui.js");
  assert.match(script.headers.get("content-type"), /^text\/javascript/);
  assert.equal((await script.text()).includes(webToken), false);
  const stylesheet = await worker.dispatchFetch(base + "/ui.css");
  assert.match(stylesheet.headers.get("content-type"), /^text\/css/);
  assert.match(await stylesheet.text(), /\.library-card/);
  const workerScript = await worker.dispatchFetch(base + "/ui.js?pdf=worker");
  assert.match(workerScript.headers.get("content-type"), /^text\/javascript/);
  assert.match(await workerScript.text(), /WorkerMessageHandler/);
  const wasm = await worker.dispatchFetch(base + "/ui.js?pdf=wasm/openjpeg.wasm");
  assert.equal(wasm.headers.get("content-type"), "application/wasm");
  assert.equal(Buffer.from(await wasm.arrayBuffer()).subarray(0, 4).toString("hex"), "0061736d");
  assert.equal((await worker.dispatchFetch(base + "/ui.js?pdf=constructor")).status, 404);

  const sameOrigin = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "same-origin" };
  assert.equal((await worker.dispatchFetch(base + "/api/imports", { headers: sameOrigin })).status, 401);
  for (const origin of ["http://127.0.0.1:8787", "https://127.0.0.1:8787", mobile]) {
    const page = await worker.dispatchFetch(origin + "/");
    assert.match(await page.text(), /data-require-token="false"/);
    const response = await worker.dispatchFetch(origin + "/api/imports", { headers: sameOrigin });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { imports: [] });
    const crossOriginWrite = await worker.dispatchFetch(origin + "/api/library/sync", {
      method: "POST", headers: { ...sameOrigin, origin: base },
    });
    assert.equal(crossOriginWrite.status, 401);
  }
  for (const origin of [base, mobile]) {
    const path = origin + "/api/imports";
    assert.equal((await worker.dispatchFetch(path, { method: "POST" })).status, 401);
    assert.equal((await worker.dispatchFetch(path, { headers: { authorization: "Bearer invalid" } })).status, 401);
    const response = await worker.dispatchFetch(path, { headers: webAuth });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { imports: [] });
  }
  const insecure = "http://192.168.0.26:8787";
  assert.equal((await worker.dispatchFetch(insecure + "/ui.js")).status, 404);
  assert.equal((await worker.dispatchFetch(insecure + "/ui.js?pdf=worker")).status, 404);
  assert.equal((await worker.dispatchFetch(insecure + "/api/imports", { headers: webAuth })).status, 401);
  const mcpCall = await worker.dispatchFetch(base + "/mcp", {
    method: "POST",
    headers: { ...webAuth, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name: "search_originals", arguments: { query: "架空メモ" },
    } }),
  });
  assert.equal(mcpCall.status, 401);
  assert.equal((await worker.dispatchFetch(base + "/api/imports", { headers: auth })).status, 200);
});

test("MarkdownとHTMLの原本を保持し、画像の意味検索から両方のメモへ戻れる", async (t) => {
  const worker = new Miniflare(convertV4MiniflareOptions({
    ...workerOptions,
    bindings: {
      ...workerOptions.bindings, WORKERS_AI_ACCOUNT_ID: "1".repeat(32), WORKERS_AI_API_TOKEN: "local-test-token",
    },
    async outboundService(request) {
      const { input, messages } = await request.json();
      const data = (input ?? messages).map((value, index) => {
        const embedding = Array(256).fill(0);
        embedding[Array.isArray(value) || value.includes("架空の画像検索") ? 0 : 1] = 1;
        return { index, embedding };
      });
      return Response.json({ success: true, result: { data } });
    },
  }));
  t.after(() => worker.dispose());
  await migrate(worker);
  const image = new Uint8Array(Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jidcAAAAASUVORK5CYII=", "base64",
  ));
  const notes = [];
  for (const [format, name, source, fromEditor] of [
    ["markdown", "report.md", "# 構成の説明\n\n![同梱の画像](assets/photo.png)"],
    ["html", "report.html", '<h1>追加の説明</h1><script>検索対象外の文字</script><img src="assets/photo.png" alt="同梱の画像"><img src="https://example.test/unused.png" alt="外部画像">'],
    ["markdown", "editor.md", '<p><strong>エディターで作成</strong></p><img src="assets/photo.png" alt="同梱の画像">', true],
  ]) {
    const form = new FormData();
    form.set("format", format);
    form.set("body", new File([source], name));
    if (fromEditor) form.set("editor", "1");
    form.set("image:assets/photo.png", new File([image], "photo.png"));
    const request = new Request(base + "/api/notes", { method: "POST", headers: auth, body: form });
    const response = await worker.dispatchFetch(request.url, {
      method: request.method, headers: request.headers, body: await request.arrayBuffer(),
    });
    const note = await response.json();
    assert.equal(response.status, 201, JSON.stringify(note));
    assert.equal(note.noteFormat, format);
    const original = await (await worker.dispatchFetch(note.downloadUrl)).text();
    if (fromEditor) assert.match(original, /^\*\*エディターで作成\*\*/);
    else assert.equal(original, source);
    const view = base + "/api/notes/" + note.id;
    assert.equal((await worker.dispatchFetch(view)).status, 401);
    const preview = await (await worker.dispatchFetch(view, { headers: auth })).json();
    assert.match(JSON.stringify(preview.nodes), /"path":"assets\/photo.png"/);
    assert.doesNotMatch(JSON.stringify(preview.nodes), /unused\.png|検索対象外の文字/);
    assert.deepEqual(new Uint8Array(await (await worker.dispatchFetch(preview.attachments[0].downloadUrl)).arrayBuffer()), image);
    notes.push({ ...note, attachmentId: preview.attachments[0].id });
  }
  assert.equal(notes[0].attachmentId, notes[1].attachmentId);
  const search = async (query, mode) => (await worker.dispatchFetch(base + "/api/search", {
    method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ query, mode }),
  })).json();
  let matches;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    ({ results: matches } = await search("架空の画像検索", "semantic"));
    if (matches.length) break;
    await delay(20);
  }
  assert.deepEqual(matches.map(({ id }) => id), [notes[0].attachmentId]);
  assert.deepEqual(matches[0].parentNotes.map(({ id }) => id).sort(), notes.map(({ id }) => id).sort());
  assert.equal((await search("追加の説明", "text")).results[0].id, notes[1].id);
  assert.deepEqual((await search("検索対象外の文字", "text")).results, []);

  const target = base + "/api/notes/" + notes[0].id;
  const update = (version, format, content) => worker.dispatchFetch(target, {
    method: "PATCH", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ version, format, content }),
  });
  const reply = await update(null, "html", '<h2>編集後の説明</h2><img src="assets/photo.png" alt="そのままの画像">');
  const revision = await reply.json();
  assert.equal(reply.status, 200, JSON.stringify(revision));
  assert.equal(revision.id, notes[0].id);
  assert.equal((await update(null, "text", "古い編集内容")).status, 409);
  const edited = await (await worker.dispatchFetch(target, { headers: auth })).json();
  assert.equal(edited.version, revision.version);
  assert.equal(edited.format, "html");
  assert.equal(edited.attachments[0].id, notes[0].attachmentId);
  assert.match(JSON.stringify(edited.nodes), /編集後の説明/);
  assert.match(JSON.stringify(edited.nodes), /assets\/photo\.png/);
  assert.match(await (await worker.dispatchFetch(notes[0].downloadUrl)).text(), /^# 構成の説明/);
  assert.deepEqual((await search("構成の説明", "text")).results, []);
  assert.equal((await search("編集後の説明", "text")).results[0].id, notes[0].id);
});

test("メモ本文とラベルを別々に保持し、同時編集ではまとめて保存する", async (t) => {
  const worker = new Miniflare(convertV4MiniflareOptions(workerOptions));
  t.after(() => worker.dispose());
  await migrate(worker);
  const form = new FormData();
  form.set("format", "text");
  form.set("body", new File(["元の本文"], "タグの確認.txt"));
  form.set("labels", '#abcd #1234 #abcd #"作業 メモ"');
  const request = new Request(base + "/api/notes", { method: "POST", headers: auth, body: form });
  const created = await worker.dispatchFetch(request.url, {
    method: "POST", headers: request.headers, body: await request.arrayBuffer(),
  });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const url = base + "/api/notes/" + id;
  const read = async () => (await worker.dispatchFetch(url, { headers: auth })).json();
  const patch = (changes) => worker.dispatchFetch(url, {
    method: "PATCH", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(changes),
  });

  const opened = await read();
  assert.deepEqual(opened.nodes, [{ tag: "p", children: ["元の本文"] }]);
  assert.deepEqual(opened.labels, ["abcd", "1234", "作業 メモ"]);
  const saved = await patch({
    version: opened.version, format: "text", content: "新しい本文", labels: "#作業",
    expectedLabels: opened.labels,
  });
  assert.equal(saved.status, 200);
  const { version } = await saved.json();
  assert.equal((await patch({
    version, format: "text", content: "競合した本文", labels: "#競合", expectedLabels: opened.labels,
  })).status, 409);
  const edited = await read();
  assert.deepEqual(edited.nodes, [{ tag: "p", children: ["新しい本文"] }]);
  assert.deepEqual(edited.labels, ["作業"]);
  assert.equal(edited.version, version);

  const filtered = await worker.dispatchFetch(base + "/api/library?" + new URLSearchParams({ label: "作業" }), { headers: auth });
  assert.deepEqual((await filtered.json()).items.map((item) => item.id), [id]);
  assert.equal((await patch({ version, labels: "", expectedLabels: edited.labels })).status, 200);
  const cleared = await read();
  assert.deepEqual(cleared.nodes, edited.nodes);
  assert.deepEqual(cleared.labels, []);
  assert.equal(cleared.version, version);
});

test("新規・既存メモに画像とPDFを添付し、同名の原本と本文を保持する", async (t) => {
  const worker = new Miniflare(convertV4MiniflareOptions(workerOptions));
  t.after(() => worker.dispose());
  await migrate(worker);
  const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jidcAAAAASUVORK5CYII=", "base64");
  const pdf = "%PDF-1.7\n参考資料\n%%EOF\n";
  const send = async (url, method, form) => {
    const request = new Request(url, { method, headers: auth, body: form });
    return worker.dispatchFetch(url, { method, headers: request.headers, body: await request.arrayBuffer() });
  };
  const form = new FormData();
  form.set("format", "text");
  form.set("body", new File(["添付するメモの本文"], "メモ.txt"));
  form.append("attachment", new File([image], "preview.png"));
  const created = await send(base + "/api/notes", "POST", form);
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const url = base + "/api/notes/" + id;
  const read = async () => (await worker.dispatchFetch(url, { headers: auth })).json();
  const patch = (changes, files) => {
    const form = new FormData();
    form.set("changes", JSON.stringify(changes));
    for (const file of files) form.append("attachment", file);
    return send(url, "PATCH", form);
  };

  const before = await read();
  assert.deepEqual(before.attachments.map(({ fileName }) => fileName), ["preview.png"]);
  const saved = await patch({ version: before.version }, [
    new File([image], "preview.png"),
    new File([image], "dropped.png"),
    new File([pdf], "reference.pdf"),
  ]);
  assert.equal(saved.status, 200);
  const first = await read();
  assert.deepEqual(first.nodes, before.nodes);
  assert.deepEqual(first.attachments.map(({ fileName }) => fileName), ["dropped.png", "preview.png", "reference.pdf"]);
  assert.equal(first.attachments[2].mimeType, "application/pdf");
  assert.equal(await (await worker.dispatchFetch(first.attachments[2].downloadUrl)).text(), pdf);
  assert.deepEqual(Buffer.from(await (await worker.dispatchFetch(first.attachments[0].downloadUrl)).arrayBuffer()), image);

  assert.equal((await patch({ version: before.version }, [new File([pdf], "stale.pdf")])).status, 409);
  assert.equal((await patch({ version: first.version, labels: "#競合", expectedLabels: ["古いラベル"] },
    [new File(["%PDF-1.7\n競合した添付\n%%EOF\n"], "conflict.pdf")])).status, 409);
  const sync = await worker.dispatchFetch(base + "/api/library/sync", { method: "POST", headers: auth });
  assert.equal(sync.status, 200);
  const library = await worker.dispatchFetch(base + "/api/library", { headers: auth });
  assert.equal((await library.json()).items.some(({ fileName }) => fileName === "conflict.pdf"), false);
  assert.deepEqual((await read()).attachments.map(({ fileName }) => fileName), first.attachments.map(({ fileName }) => fileName));
  const replacement = "%PDF-1.7\n別の資料\n%%EOF\n";
  const updated = await patch({
    version: first.version, format: "text", content: "本文と添付を一緒に保存", labels: "#資料", expectedLabels: [],
  }, [new File([replacement], "reference.pdf")]);
  assert.equal(updated.status, 200);
  const last = await read();
  assert.deepEqual(last.nodes, [{ tag: "p", children: ["本文と添付を一緒に保存"] }]);
  assert.deepEqual(last.labels, ["資料"]);
  const renamed = last.attachments.find(({ fileName }) => fileName === "reference (2).pdf");
  assert.ok(renamed);
  assert.equal(await (await worker.dispatchFetch(renamed.downloadUrl)).text(), replacement);

  // 同じ原本を使う別のメモや同じメモ内の別名は残す。
  form.set("body", new File(["別のメモの本文"], "別のメモ.txt"));
  const second = await send(base + "/api/notes", "POST", form);
  assert.equal(second.status, 201);
  const secondId = (await second.json()).id;
  const { id: imageId, path } = last.attachments.find(({ fileName }) => fileName === "preview.png");
  const remove = (version) => worker.dispatchFetch(url, {
    method: "PATCH", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ version, removedAttachments: [{ id: imageId, path }] }),
  });
  assert.equal((await remove(first.version)).status, 409);
  assert.equal((await remove(last.version)).status, 200);
  const detached = await read();
  assert.equal(detached.attachments.some((file) => file.path === path), false);
  assert.equal(detached.attachments.find((file) => file.path === "dropped.png").id, imageId);
  assert.deepEqual(detached.nodes, last.nodes);
  assert.deepEqual(detached.labels, last.labels);
  const other = await worker.dispatchFetch(base + "/api/notes/" + secondId, { headers: auth });
  assert.equal((await other.json()).attachments[0].id, imageId);

  const replaced = await patch({
    version: detached.version, removedAttachments: [{ id: renamed.id, path: renamed.path }],
  }, [new File([replacement], "別名.pdf")]);
  assert.equal(replaced.status, 200);
  const final = await read();
  assert.equal(final.attachments.some((file) => file.path === renamed.path), false);
  assert.equal(final.attachments.find((file) => file.path === "別名.pdf").id, renamed.id);
  assert.equal(await (await worker.dispatchFetch(renamed.downloadUrl)).text(), replacement);
});

test("ZIPなどの任意の原本を分割登録し、メモとは確定時に関連付ける", async (t) => {
  const worker = new Miniflare(convertV4MiniflareOptions(workerOptions));
  t.after(() => worker.dispose());
  await migrate(worker);
  const api = (path, method = "GET", body, headers = {}) => worker.dispatchFetch(base + path, {
    method, headers: { ...auth, ...headers }, body,
  });
  const json = { "content-type": "application/json" };
  const begin = (size, attachment, fileName = "まとめ.ZIP") => api("/api/uploads", "POST",
    JSON.stringify({ size, fileName, mimeType: "application/zip", attachment }), json);
  assert.equal((await begin(300_000_001, false)).status, 413);
  const { id, partSize } = await (await begin(8 * 1024 ** 2 + 1, true)).json();
  const path = "/api/uploads/" + id;
  assert.equal((await api(path + "/2", "PUT", Uint8Array.of(1, 2), { "content-length": "2" })).status, 400);
  const firstBytes = new Uint8Array(partSize);
  firstBytes.set([0x50, 0x4b, 0x03, 0x04]);
  const parts = [];
  for (const [number, bytes] of [[1, firstBytes], [2, Uint8Array.of(123)]]) {
    const response = await api(path + "/" + number, "PUT", bytes);
    const detail = await response.json();
    assert.equal(response.status, 200, detail.error);
    assert.equal(detail.partNumber, number);
    assert.equal(typeof detail.etag, "string");
    assert.ok(detail.etag.length);
    parts.push(detail);
  }
  const finish = (url, parts) => api(url, "POST", JSON.stringify({ parts }), json);
  assert.equal((await finish(path, parts.slice(0, 1))).status, 400);
  const finished = await finish(path, parts);
  assert.equal(finished.status, 201, await finished.text());
  assert.deepEqual(await (await finish(path, parts)).json(), { id });
  await api("/api/library/sync", "POST");
  assert.deepEqual((await (await api("/api/library")).json()).items, []);

  const form = new FormData();
  form.set("format", "text");
  form.set("body", new File(["添付の確認"], "メモ.txt"));
  form.append("uploadedAttachment", id);
  form.append("attachment", new File(["ZIPのバイト列"], "小さい.zip", { type: "application/zip" }));
  const request = new Request(base + "/api/notes", { method: "POST", body: form });
  const note = await api("/api/notes", "POST", await request.arrayBuffer(), Object.fromEntries(request.headers));
  assert.equal(note.status, 201);
  const details = await (await api("/api/notes/" + (await note.json()).id)).json();
  assert.deepEqual(details.attachments.map(({ fileName }) => fileName), ["まとめ.ZIP", "小さい.zip"]);
  const [attachment] = details.attachments;
  const savedBytes = new Uint8Array(await (await worker.dispatchFetch(attachment.downloadUrl)).arrayBuffer());
  assert.deepEqual(savedBytes.subarray(0, 4), firstBytes.subarray(0, 4));
  assert.equal(savedBytes.at(-1), 123);
  assert.equal(attachment.size, partSize + 1);

  const empty = await (await begin(0, false, "空ファイル.zip")).json();
  const standalone = await finish("/api/uploads/" + empty.id, []);
  assert.equal(standalone.status, 201);
  assert.equal((await standalone.json()).size, 0);
  const aborted = await (await begin(128, false)).json();
  assert.equal((await api("/api/uploads/" + aborted.id, "DELETE")).status, 200);
  assert.equal((await finish("/api/uploads/" + aborted.id, [])).status, 404);
});

test("既存の資料を一覧化し、添付の合計サイズ・ラベル・ゴミ箱を反映する", async (t) => {
  const worker = new Miniflare(convertV4MiniflareOptions(workerOptions));
  t.after(() => worker.dispose());
  await migrate(worker);
  const bucket = await worker.getR2Bucket("ORIGINALS");
  const db = await worker.getD1Database("DB");
  const note = "a".repeat(32);
  const file = "b".repeat(32);
  const image = "c".repeat(32);
  for (const [id, fileName, mimeType, bytes] of [
    [note, "original.txt", "text/plain", "parent"],
    [file, "Zulu.md", "text/markdown", "other"],
    [image, "child.txt", "text/plain", "attachment only"],
  ]) {
    await bucket.put(id, bytes, { customMetadata: { fileName, mimeType } });
  }
  await db.prepare("INSERT INTO keep_notes VALUES (?, 'fixture', ?)").bind(note, JSON.stringify({
    title: "Alpha", labels: ["Work"], createdTimestampUsec: 1700000000000000, userEditedTimestampUsec: 1800000000000000,
  })).run();
  await db.prepare("INSERT INTO note_attachments VALUES (?, ?, 'child.txt')").bind(note, image).run();
  const api = (path, options = {}) => worker.dispatchFetch(base + path, { ...options, headers: { ...auth, ...options.headers } });
  assert.equal((await worker.dispatchFetch(base + "/api/library")).status, 401);
  assert.deepEqual(await (await api("/api/library/sync", { method: "POST" })).json(), { complete: true });
  const list = async (query = "") => (await api("/api/library" + query)).json();
  const initial = await list();
  assert.deepEqual(initial.items.map(({ id }) => id), [note, file]);
  assert.deepEqual(initial.labels, ["Work"]);
  assert.equal(initial.items[0].size, "parentattachment only".length);
  for (const [sort, ascending] of [
    ["created", [note, file]], ["updated", [file, note]], ["name", [note, file]],
    ["type", [file, note]], ["size", [file, note]],
  ]) {
    assert.deepEqual((await list("?sort=" + sort + "&direction=asc")).items.map(({ id }) => id), ascending);
    assert.deepEqual((await list("?sort=" + sort + "&direction=desc")).items.map(({ id }) => id), [...ascending].reverse());
  }
  const patch = (id, changes) => api("/api/library/" + id, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(changes),
  });
  assert.equal((await patch(file, { label: "Archive", add: true })).status, 200);
  assert.deepEqual((await list("?sort=label&direction=asc")).items.map(({ id }) => id), [file, note]);
  assert.deepEqual((await list("?sort=label&direction=desc")).items.map(({ id }) => id), [note, file]);
  assert.deepEqual((await list("?label=Archive")).items.map(({ id }) => id), [file]);
  assert.equal((await patch(file, { label: "Archive", add: false })).status, 200);
  assert.deepEqual((await list()).labels, ["Work"]);

  const search = async () => (await (await api("/api/search", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "attachment only", mode: "text", includeLibrary: true }),
  })).json()).results;
  await api("/api/files/" + image + "/index", { method: "POST" });
  for (let attempt = 0; attempt < 100 && !(await search()).length; attempt += 1) await delay(20);
  const [match] = await search();
  assert.equal(match.id, image);
  assert.deepEqual([match.name, match.manageable, match.labels], ["child.txt", 0, []]);
  assert.equal(match.parentNotes[0].id, note);
  assert.equal((await patch(note, { trashed: true })).status, 200);
  assert.deepEqual((await list()).items.map(({ id }) => id), [file]);
  assert.deepEqual((await list("?view=trash")).items.map(({ id }) => id), [note]);
  assert.deepEqual(await search(), []);
  assert.equal((await patch(note, { trashed: false })).status, 200);
  assert.deepEqual((await list("?view=trash")).items, []);
  assert.equal((await search())[0].id, image);
});

test("MCPで6形式の原本を登録し、同じバイト列を取得できる", async () => {
  const descriptor = await (await rpc("tools/list")).json();
  assert.deepEqual(descriptor.result.tools[0]._meta["openai/fileParams"], ["file"]);
  const discovery = await (await rpc("server/discover")).json();
  assert.ok(discovery.result.supportedVersions.includes("2026-07-28"));

  for (const [index, [fileName, mimeType]] of files.entries()) {
    const original = Uint8Array.of(0, index, 127, 128, 255);
    const path = "/sample-" + index;
    downloads.set(path, original);
    const file = {
      file_id: "sample-" + index,
      download_url: "https://files.oaiusercontent.com" + path,
      file_name: fileName,
      mime_type: mimeType,
    };
    const params = { name: "register_attachment", arguments: { file } };
    const result = (await (await rpc("tools/call", params)).json()).result;
    assert.equal(result.isError, undefined, JSON.stringify(result));
    const receipt = result.structuredContent;
    const response = await runtime.dispatchFetch(receipt.downloadUrl);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), mimeType);
    assert.equal(receipt.fileName, fileName);
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), original);
    await waitForIndex(receipt.id, "skipped");

    const callsBeforeRetry = outgoingRequests;
    const replay = (await (await rpc("tools/call", params)).json()).result.structuredContent;
    assert.equal(replay.id, receipt.id);
    assert.equal(outgoingRequests, callsBeforeRetry);

    const refreshed = (await (await rpc("tools/call", {
      name: "get_original", arguments: { id: receipt.id },
    })).json()).result.structuredContent;
    assert.equal(refreshed.id, receipt.id);
    assert.equal((await runtime.dispatchFetch(refreshed.downloadUrl)).status, 200);
  }
});

test("HTTPとMCPのテキストを同じ検索で取得し、分割境界でも重複しない", async () => {
  const keyword = "ローカル計画ABC";
  const body = "あ".repeat(128 * 1024 - 3) + keyword + "。" + keyword;
  const upload = await runtime.dispatchFetch(base + "/api/files", {
    method: "POST",
    headers: { ...auth, "content-type": "text/plain; charset=utf-8", "x-file-name": "plan.txt" },
    body,
  });
  assert.equal(upload.status, 201);
  const source = await upload.json();
  assert.equal(source.indexStatus, "pending");
  assert.equal(source.mimeType, "text/plain");
  await waitForIndex(source.id, "indexed");

  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(keyword, "utf16le")]);
  downloads.set("/indexed-sample", utf16);
  const registered = await rpc("tools/call", {
    name: "register_attachment",
    arguments: {
      file: {
        file_id: "indexed-sample",
      download_url: "https://sdmntprjapaneast.oaiusercontent.com/indexed-sample",
        file_name: "sample.md",
      },
    },
  });
  const { structuredContent: attached } = (await registered.json()).result;
  assert.ok(attached);
  await waitForIndex(attached.id, "indexed");

  const search = { name: "search_originals", arguments: { query: "ローカル計画abc" } };
  const result = (await (await rpc("tools/call", search)).json()).result.structuredContent;
  assert.equal(result.results.length, 2);
  assert.deepEqual(new Set(result.results.map((item) => item.id)), new Set([source.id, attached.id]));
  for (const item of result.results) {
    assert.ok(item.excerpt.includes(keyword));
    const download = await runtime.dispatchFetch(item.downloadUrl);
    assert.equal(download.status, 200);
    if (item.id === source.id) {
      assert.equal(await download.text(), body);
    } else {
      assert.deepEqual(Buffer.from(await download.arrayBuffer()), utf16);
    }
  }

  const apiResult = await runtime.dispatchFetch(base + "/api/search", {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ query: "存在しない文字列" }),
  });
  assert.equal(apiResult.status, 200);
  assert.deepEqual(await apiResult.json(), { results: [] });
  assert.equal((await rpc("tools/call", search, {})).status, 401);
});

test("索引導入前に登録した原本を再登録せずに索引化できる", async () => {
  const id = "a".repeat(32);
  const bucket = await runtime.getR2Bucket("ORIGINALS");
  await bucket.put(id, "保管済みの原本", {
    customMetadata: { fileName: "legacy.txt", mimeType: "text/plain" },
  });
  const endpoint = base + "/api/files/" + id + "/index";
  const status = await runtime.dispatchFetch(endpoint, { headers: auth });
  assert.deepEqual(await status.json(), { id, indexStatus: "not_indexed" });

  const retry = await runtime.dispatchFetch(endpoint, { method: "POST", headers: auth });
  assert.equal(retry.status, 202);
  await waitForIndex(id, "indexed");
});

test("HTTP登録も原本を返し、署名の改変と期限切れを拒否する", async () => {
  const original = Uint8Array.of(33, 127, 255);
  const response = await runtime.dispatchFetch(base + "/api/files", {
    method: "POST",
    headers: { ...auth, "x-file-name": encodeURIComponent("未対応.dat") },
    body: original,
  });
  assert.equal(response.status, 201);
  const receipt = await response.json();
  const download = await runtime.dispatchFetch(receipt.downloadUrl);
  assert.deepEqual(new Uint8Array(await download.arrayBuffer()), original);
  assert.match(download.headers.get("content-disposition"), /^attachment;/);

  const tampered = new URL(receipt.downloadUrl);
  tampered.searchParams.set("signature", "0".repeat(64));
  assert.equal((await runtime.dispatchFetch(tampered)).status, 403);
  const expired = new URL(receipt.downloadUrl);
  expired.searchParams.set("expires", "1");
  assert.equal((await runtime.dispatchFetch(expired)).status, 403);
});

test("署名付きプレビューはPDFをインライン表示し、動画の範囲取得に対応する", async () => {
  const register = async (fileName, type, body) => {
    const response = await runtime.dispatchFetch(base + "/api/files", {
      method: "POST", headers: { ...auth, "x-file-name": encodeURIComponent(fileName), "content-type": type }, body,
    });
    assert.equal(response.status, 201);
    const data = await response.json();
    const preview = new URL(data.downloadUrl);
    preview.searchParams.set("preview", "1");
    return { preview, download: data.downloadUrl };
  };
  const pdfBytes = "%PDF-1.7\npreview\n%%EOF";
  const pdf = await register("確認.pdf", "application/octet-stream", pdfBytes);
  const viewed = await runtime.dispatchFetch(pdf.preview);
  assert.equal(viewed.status, 200);
  assert.equal(viewed.headers.get("content-type"), "application/pdf");
  assert.match(viewed.headers.get("content-disposition"), /^inline;/);
  assert.equal(await viewed.text(), pdfBytes);
  const head = await runtime.dispatchFetch(pdf.preview, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), String(pdfBytes.length));
  assert.equal(await head.text(), "");
  const raw = await runtime.dispatchFetch(pdf.download);
  assert.match(raw.headers.get("content-disposition"), /^attachment;/);
  await raw.body.cancel();

  const movie = await register("動画.mp4", "video/mp4", "abcdefgh");
  for (const [range, contentRange, expected] of [
    ["bytes=1-3", "bytes 1-3/8", "bcd"],
    ["bytes=-2", "bytes 6-7/8", "gh"],
    ["bytes=0-", "bytes 0-7/8", "abcdefgh"],
  ]) {
    const partial = await runtime.dispatchFetch(movie.preview, { headers: { range } });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get("content-range"), contentRange);
    assert.equal(partial.headers.get("content-length"), String(expected.length));
    assert.equal(await partial.text(), expected);
  }
  const invalid = await runtime.dispatchFetch(movie.preview, { headers: { range: "bytes=9-" } });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get("content-range"), "bytes */8");
  movie.preview.searchParams.delete("signature");
  assert.equal((await runtime.dispatchFetch(movie.preview)).status, 403);
  const html = await register("実行不可.html", "text/html", "example");
  assert.equal((await runtime.dispatchFetch(html.preview)).status, 415);
  const broken = await register("壊れた.pdf", "application/pdf", "no header");
  assert.equal((await runtime.dispatchFetch(broken.preview)).status, 415);
});

test("無認証、未許可ホスト、リダイレクト、上限超過を拒否する", async () => {
  const tool = (download_url) => ({
    name: "register_attachment", arguments: { file: { file_id: "blocked", download_url } },
  });
  assert.equal((await rpc("tools/call", tool("https://example.test/file"), {})).status, 401);
  const callsBeforeBlock = outgoingRequests;
  const untrusted = await rpc("tools/call", tool("https://example.test/file"));
  assert.equal((await untrusted.json()).result.isError, true);
  assert.equal(outgoingRequests, callsBeforeBlock);
  const redirect = await rpc("tools/call", tool("https://files.oaiusercontent.com/redirect"));
  assert.equal((await redirect.json()).result.isError, true);
  assert.equal(outgoingRequests, callsBeforeBlock + 1);

  const tooLarge = await runtime.dispatchFetch(base + "/api/files", {
    method: "POST", headers: auth, body: new Uint8Array(8 * 1024 * 1024 + 1),
  });
  assert.equal(tooLarge.status, 413);
});

test("Workers AIのテキスト埋め込みで言い換えを検索し、部分一致は推論なしで使える", async () => {
  const account = "1".repeat(32);
  const calls = [];
  let failInference = false;
  const worker = new Miniflare(convertV4MiniflareOptions({
    ...workerOptions,
    bindings: { ...workerOptions.bindings, WORKERS_AI_ACCOUNT_ID: account, WORKERS_AI_API_TOKEN: "local-test-token" },
    async outboundService(request) {
      const url = new URL(request.url);
      assert.equal(url.origin, "https://api.cloudflare.com");
      assert.equal(url.pathname, "/client/v4/accounts/" + account + "/ai/run/@cf/google/embeddinggemma-2");
      assert.equal(request.headers.get("authorization"), "Bearer local-test-token");
      const { input, messages, dimensions } = await request.json();
      assert.equal(dimensions, 256);
      calls.push(...(input ?? messages));
      if (failInference) return Response.json({ success: false }, { status: 503 });
      const data = (input ?? messages).map((value, index) => {
        const embedding = Array(256).fill(0);
        if (Array.isArray(value)) {
          assert.deepEqual(value, [{
            role: "user",
            content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AQID" } }],
          }]);
          embedding[0] = 0.96;
          embedding[1] = 0.28;
        } else if (value.includes("議事録") || value.includes("打ち合わせ")) embedding[0] = 3;
        else {
          embedding[0] = 0.62;
          embedding[1] = Math.sqrt(1 - 0.62 ** 2);
        }
        return { index, embedding };
      });
      return Response.json({ success: true, result: { data } });
    },
  }));
  try {
    await migrate(worker);
    const ids = [];
    for (const body of ["会議の議事録をまとめました。", "鉄道の切符を購入しました。"]) {
      const upload = await worker.dispatchFetch(base + "/api/files", {
        method: "POST", headers: { ...auth, "content-type": "text/plain" }, body,
      });
      assert.equal(upload.status, 201);
      ids.push((await upload.json()).id);
    }
    const image = await worker.dispatchFetch(base + "/api/files", {
      method: "POST", headers: { ...auth, "content-type": "image/png" },
      body: Uint8Array.of(1, 2, 3),
    });
    assert.equal(image.status, 201);
    ids.push((await image.json()).id);
    for (const id of ids) {
      let status;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const response = await worker.dispatchFetch(base + "/api/files/" + id + "/index", { headers: auth });
        status = (await response.json()).semanticStatus;
        if (status === "indexed") break;
        assert.ok(["pending", "processing"].includes(status), status);
        await delay(20);
      }
      assert.equal(status, "indexed");
    }
    const search = (query, mode) => worker.dispatchFetch(base + "/api/search", {
      method: "POST", headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ query, mode }),
    });
    const callsBeforeExact = calls.length;
    const exact = await search("打ち合わせの記録", "text");
    assert.deepEqual(await exact.json(), { results: [] });
    assert.equal(calls.length, callsBeforeExact);

    const semantic = await search("打ち合わせの記録", "semantic");
    assert.equal(semantic.status, 200);
    const { results } = await semantic.json();
    assert.deepEqual(results.map((item) => item.id), [ids[0], ids[2]]);
    assert.equal(results[0].excerpt, "会議の議事録をまとめました。");
    assert.equal(results[1].mimeType, "image/png");
    assert.equal(calls.at(-1), "task: search result | query: 打ち合わせの記録");

    const mcp = await worker.dispatchFetch(base + "/mcp", {
      method: "POST", headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "search_originals", arguments: { query: "打ち合わせの記録" } },
      }),
    });
    assert.equal(mcp.status, 200);
    const toolResult = (await mcp.json()).result.structuredContent;
    assert.deepEqual(toolResult.results.map((item) => item.id), [ids[0], ids[2]]);

    failInference = true;
    const hybrid = await search("議事録", "hybrid");
    assert.equal(hybrid.status, 200);
    const fallback = await hybrid.json();
    assert.equal(fallback.semanticUnavailable, true);
    assert.deepEqual(fallback.results.map((item) => item.id), [ids[0]]);
  } finally {
    await worker.dispose();
  }
});

test("動画の発言と映像を別々に検索し、該当区間と原本を返す", async () => {
  const mediaToken = "local-media-test-token-".padEnd(32, "0");
  const worker = new Miniflare(convertV4MiniflareOptions({
    ...workerOptions,
    bindings: {
      ...workerOptions.bindings,
      WORKERS_AI_ACCOUNT_ID: "1".repeat(32),
      WORKERS_AI_API_TOKEN: "local-test-token",
      MEDIA_API_TOKEN: mediaToken,
    },
    async outboundService(request) {
      const url = new URL(request.url);
      if (url.origin === "http://127.0.0.1:8793") {
        assert.equal(url.pathname, "/prepare");
        assert.equal(request.headers.get("authorization"), "Bearer " + mediaToken);
        assert.deepEqual(new Uint8Array(await request.arrayBuffer()), Uint8Array.of(1, 2, 3));
        return Response.json({ wav: "BAUG", clips: [{ start: 4, end: 8, data: "BwgJ" }] });
      }
      assert.equal(url.origin, "https://api.cloudflare.com");
      const body = await request.json();
      if (url.pathname.endsWith("/@cf/openai/whisper-large-v3-turbo")) {
        assert.deepEqual(body, { audio: "BAUG", vad_filter: true });
        return Response.json({ success: true, result: { segments: [{ start: 1.25, end: 3.5, text: "会議の予定です。" }] } });
      }
      assert.ok(url.pathname.endsWith("/@cf/google/embeddinggemma-2"));
      const values = body.input ?? body.messages;
      const data = values.map((value, index) => {
        if (Array.isArray(value)) {
          assert.deepEqual(value, [{ role: "user", content: [{
            type: "video_url", video_url: { url: "data:video/mp4;base64,BwgJ" },
          }] }]);
        }
        const embedding = Array(256).fill(0);
        embedding[Array.isArray(value) || value.includes("赤い傘") ? 1 : 0] = 1;
        return { index, embedding };
      });
      return Response.json({ success: true, result: { data } });
    },
  }));
  try {
    await migrate(worker);
    const upload = await worker.dispatchFetch(base + "/api/files", {
      method: "POST", headers: { ...auth, "content-type": "video/mp4" }, body: Uint8Array.of(1, 2, 3),
    });
    assert.equal(upload.status, 201);
    const { id } = await upload.json();
    let status;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const response = await worker.dispatchFetch(base + "/api/files/" + id + "/index", { headers: auth });
      status = (await response.json()).semanticStatus;
      if (status === "indexed") break;
      assert.ok(["pending", "processing"].includes(status), status);
      await delay(20);
    }
    assert.equal(status, "indexed");
    for (const [query, matchType, startSeconds, endSeconds] of [
      ["打ち合わせ", "speech", 1.25, 3.5],
      ["赤い傘", "scene", 4, 8],
    ]) {
      const response = await worker.dispatchFetch(base + "/mcp", {
        method: "POST", headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "tools/call",
          params: { name: "search_originals", arguments: { query, mode: "semantic" } },
        }),
      });
      const { results } = (await response.json()).result.structuredContent;
      assert.equal(results.length, 1);
      const [match] = results;
      assert.deepEqual([match.id, match.matchType, match.startSeconds, match.endSeconds],
        [id, matchType, startSeconds, endSeconds]);
      const original = await worker.dispatchFetch(match.downloadUrl);
      assert.equal(original.status, 200);
      assert.deepEqual(new Uint8Array(await original.arrayBuffer()), Uint8Array.of(1, 2, 3));
    }
  } finally {
    await worker.dispose();
  }
});

test("PDFとExcelを横断検索し、ページとセル範囲を返す", async () => {
  const documentToken = "local-document-test-token-".padEnd(32, "0");
  const pdfMime = "application/pdf";
  const xlsxMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const worker = new Miniflare(convertV4MiniflareOptions({
    ...workerOptions,
    bindings: {
      ...workerOptions.bindings,
      WORKERS_AI_ACCOUNT_ID: "1".repeat(32),
      WORKERS_AI_API_TOKEN: "local-test-token",
      DOCUMENT_API_TOKEN: documentToken,
    },
    async outboundService(request) {
      const url = new URL(request.url);
      if (url.origin === "http://127.0.0.1:8794") {
        assert.equal(request.headers.get("authorization"), "Bearer " + documentToken);
        assert.equal(await request.text(), "test original");
        if (url.pathname === "/extract/pdf") return Response.json([
          { text: "受付用品", location: { page: 1 } },
          { text: "音響機材レンタル費は税込132,000円です。", location: { page: 2 } },
        ]);
        assert.equal(url.pathname, "/extract/xlsx");
        return Response.json([
          { text: "項目: 音響機材レンタル | 税込予算額（円）: 100000", location: { sheetName: "展示会予算", cellRange: "A3:C3" } },
        ]);
      }
      assert.equal(url.origin, "https://api.cloudflare.com");
      const { input } = await request.json();
      return Response.json({ success: true, result: { data: input.map((text, index) => {
        const embedding = Array(256).fill(0);
        embedding[text.includes("受付用品") ? 1 : 0] = 1;
        return { index, embedding };
      }) } });
    },
  }));
  try {
    await migrate(worker);
    for (const [fileName, mimeType] of [["estimate.pdf", pdfMime], ["budget.xlsx", xlsxMime]]) {
      const upload = await worker.dispatchFetch(base + "/api/files", {
        method: "POST", headers: { ...auth, "content-type": mimeType, "x-file-name": fileName }, body: "test original",
      });
      assert.equal(upload.status, 201);
      const { id } = await upload.json();
      let state;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const response = await worker.dispatchFetch(base + "/api/files/" + id + "/index", { headers: auth });
        state = (await response.json()).semanticStatus;
        if (state === "indexed") break;
        assert.ok(["pending", "processing"].includes(state), state);
        await delay(20);
      }
      assert.equal(state, "indexed");
    }
    const response = await worker.dispatchFetch(base + "/mcp", {
      method: "POST", headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "tools/call",
        params: { name: "search_originals", arguments: { query: "音響機材の費用" } },
      }),
    });
    const { results } = (await response.json()).result.structuredContent;
    results.sort((a, b) => a.fileName.localeCompare(b.fileName));
    assert.deepEqual(results.map(({ fileName, location }) => [fileName, location]), [
      ["budget.xlsx", { sheetName: "展示会予算", cellRange: "A3:C3" }],
      ["estimate.pdf", { page: 2 }],
    ]);
    for (const row of results) {
      const original = await worker.dispatchFetch(row.downloadUrl);
      assert.equal(original.status, 200);
      assert.equal(await original.text(), "test original");
    }
  } finally {
    await worker.dispose();
  }
});

test("保存したKeep ZIPから再開し、添付とメモの状態を引き継いで重複を防ぐ", async () => {
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  const root = "Takeout/Keep/";
  const note = {
    title: "青空展示会の備品", textContent: "予備のワイヤレス受信機は備品庫に保管。",
    createdTimestampUsec: 1770000000123456, userEditedTimestampUsec: 1770000000654321,
    isPinned: true, isArchived: true, isTrashed: false,
    labels: [{ name: "会場準備" }],
    listContent: [{ text: "受信機を手配", isChecked: true }, { text: "電池を確認", isChecked: false }],
    attachments: [{ filePath: "fixture.txt", mimetype: "text/plain" }],
  };
  await zip.add(root + "01.json", new TextReader(JSON.stringify(note)));
  await zip.add(root + "fixture.txt", new TextReader("添付の原本データ"));
  for (let index = 2; index <= 5; index += 1) {
    await zip.add(root + "0" + index + ".json", new TextReader(JSON.stringify({
      ...note, title: "別のメモ " + index, textContent: "備品とは無関係なサンプル", labels: [],
      listContent: [], attachments: [], isTrashed: index === 3,
    })));
  }
  await zip.add(root + "01.html", new TextReader("<p>同じメモのHTML</p>"));
  const bytes = await zip.close();
  const path = base + "/api/keep/imports";
  assert.equal((await runtime.dispatchFetch(path)).status, 401);
  const upload = async () => {
    const response = await runtime.dispatchFetch(path, {
      method: "POST", headers: { ...auth, "content-type": "application/zip", "x-file-name": "takeout.zip" }, body: bytes,
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const run = async (id) => {
    const response = await runtime.dispatchFetch(path + "/" + id + "/run", { method: "POST", headers: auth });
    assert.equal(response.status, 200);
    return response.json();
  };
  const first = await upload();
  // ZIPの保存直後にプロセスが停止し、完了通知が残らなかった状態を再現する。
  const db = await runtime.getD1Database("DB");
  await db.prepare("UPDATE note_imports SET state = 'uploading' WHERE id = ?").bind(first.id).run();
  const partial = await run(first.id);
  assert.equal(partial.state, "queued", JSON.stringify(partial));
  assert.equal(partial.processed, 4);
  const history = await runtime.dispatchFetch(path, { headers: auth });
  assert.equal((await history.json()).imports.find(({ id }) => id === first.id).processed, 4);
  const finished = await run(first.id);
  assert.deepEqual([finished.state, finished.imported, finished.trashed], ["complete", 4, 1]);

  const second = await upload();
  await run(second.id);
  const repeated = await run(second.id);
  assert.deepEqual([repeated.state, repeated.imported, repeated.duplicates, repeated.trashed], ["complete", 0, 4, 1]);
  assert.equal((await db.prepare("SELECT count(*) AS count FROM keep_notes").first()).count, 4);

  const search = await rpc("tools/call", { name: "search_originals", arguments: { query: "予備のワイヤレス受信機" } });
  const { results } = (await search.json()).result.structuredContent;
  assert.equal(results.length, 1);
  assert.equal(results[0].keep.isPinned, true);
  assert.equal(results[0].keep.isArchived, true);
  const detail = await rpc("tools/call", { name: "get_original", arguments: { id: results[0].id } });
  const { keep } = (await detail.json()).result.structuredContent;
  assert.equal(keep.createdTimestampUsec, note.createdTimestampUsec);
  assert.equal(keep.userEditedTimestampUsec, note.userEditedTimestampUsec);
  assert.deepEqual(keep.labels, ["会場準備"]);
  assert.deepEqual(keep.checklist, note.listContent);
  const attachment = await runtime.dispatchFetch(keep.attachments[0].downloadUrl);
  assert.equal(await attachment.text(), "添付の原本データ");
  const reverse = await rpc("tools/call", { name: "get_original", arguments: { id: keep.attachments[0].id } });
  assert.deepEqual((await reverse.json()).result.structuredContent.parentNotes.map(({ id }) => id), [results[0].id]);
});

// Web画面と同じ形式指定で、取り込みの保存と実行を分ける。
async function uploadNoteExport(format, fileName, body, worker = runtime) {
  const response = await worker.dispatchFetch(base + "/api/imports", {
    method: "POST", headers: { ...auth, "x-import-format": format, "x-file-name": encodeURIComponent(fileName) }, body,
  });
  assert.equal(response.status, 201);
  return response.json();
}

// アップロードした元ファイルを再送せず、処理位置から実行する。
async function runNoteExport(id, worker = runtime) {
  const response = await worker.dispatchFetch(base + "/api/imports/" + id + "/run", { method: "POST", headers: auth });
  assert.equal(response.status, 200);
  return response.json();
}

test("EvernoteのENEXをUTF-8の位置から再開し、日時・タグ・添付を保持する", async () => {
  const header = '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export4.dtd">\n<en-export>';
  const notes = Array.from({ length: 5 }, (_, index) => {
    const last = index === 4;
    const body = last ? "北館の青いロッカー" : (index === 3 ? "日本語📘".repeat(2900) : "検証メモ");
    const content = `<en-note><div>${body}</div><en-todo checked="true"/>確認しました</en-note>`;
    const resource = last
      ? '<resource><data encoding="base64">AQID</data><mime>image/png</mime>'
        + '<resource-attributes><file-name>写真.png</file-name></resource-attributes></resource>' : "";
    return `<note><title>Evernote備品${index}</title><content><![CDATA[${content}]]></content>`
      + "<created>20250102T030405Z</created><updated>20251224T050607Z</updated><tag>備品</tag>"
      + resource + "</note>";
  });
  const file = header + notes.join("\r\n") + "</en-export>";
  const first = await uploadNoteExport("evernote", "notebook.enex", file);
  const partial = await runNoteExport(first.id);
  assert.deepEqual([partial.state, partial.processed, partial.imported], ["queued", 4, 4], JSON.stringify(partial));
  const db = await runtime.getD1Database("DB");
  const stored = await db.prepare("SELECT byte_offset FROM note_imports WHERE id = ?").bind(first.id).first();
  assert.equal(stored.byte_offset, Buffer.byteLength(header + notes.slice(0, 4).join("\r\n")));
  const finished = await runNoteExport(first.id);
  assert.deepEqual([finished.state, finished.processed, finished.imported], ["complete", 5, 5], JSON.stringify(finished));
  const again = await uploadNoteExport("evernote", "notebook-copy.enex", file);
  await runNoteExport(again.id);
  const repeated = await runNoteExport(again.id);
  assert.deepEqual([repeated.imported, repeated.duplicates], [0, 5]);

  const response = await rpc("tools/call", { name: "search_originals", arguments: { query: "北館の青いロッカー" } });
  const { results } = (await response.json()).result.structuredContent;
  assert.equal(results.length, 1);
  const source = results[0].sourceNote;
  assert.equal(source.source, "evernote");
  assert.equal(source.createdAt, "2025-01-02T03:04:05.000Z");
  assert.equal(source.updatedAt, "2025-12-24T05:06:07.000Z");
  assert.deepEqual(source.tags, ["備品"]);
  const detail = await rpc("tools/call", { name: "get_original", arguments: { id: results[0].id } });
  const item = (await detail.json()).result.structuredContent.sourceNote.attachments[0];
  assert.equal(item.fileName, "写真.png");
  const original = await runtime.dispatchFetch(item.downloadUrl);
  assert.deepEqual(new Uint8Array(await original.arrayBuffer()), Uint8Array.of(1, 2, 3));
});

test("Notionの分割ZIPを取り込み、Markdown・CSVの出典と画像の元ファイルを返す", async () => {
  const makeZip = () => new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  const inner = makeZip();
  const root = "展示会 eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee/";
  const page = "備品 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.md";
  await inner.add(root + page, new TextReader("# 展示会の備品記録\n舞台袖の鍵は受付に預ける。 ![青](./図%20面.png)"));
  await inner.add(root + "図 面.png", new Uint8ArrayReader(Uint8Array.of(4, 5, 6)));
  await inner.add(root + "予備品 bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.csv", new TextReader("品目,個数\n予備LEDランプ,12\n"));
  const outer = makeZip();
  await outer.add("Export-test-Part-1.zip", new Uint8ArrayReader(await inner.close()));
  const data = await outer.close();
  const first = await uploadNoteExport("notion", "workspace.zip", data);
  const finished = await runNoteExport(first.id);
  assert.deepEqual([finished.state, finished.imported], ["complete", 2], JSON.stringify(finished));
  const second = await uploadNoteExport("notion", "workspace-copy.zip", data);
  const repeated = await runNoteExport(second.id);
  assert.deepEqual([repeated.state, repeated.imported, repeated.duplicates], ["complete", 0, 2]);
  const search = async (query) => {
    const response = await rpc("tools/call", { name: "search_originals", arguments: { query } });
    return (await response.json()).result.structuredContent.results;
  };
  const pages = await search("舞台袖の鍵");
  assert.equal(pages.length, 1);
  assert.deepEqual(pages[0].sourceNote, {
    source: "notion", title: "備品", path: root + page, hierarchy: ["展示会"], kind: "page",
  });
  const tables = await search("予備LEDランプ");
  assert.equal(tables.length, 1);
  assert.equal(tables[0].sourceNote.kind, "database");
  assert.match(tables[0].excerpt, /予備LEDランプ,12/);
  const detail = await rpc("tools/call", { name: "get_original", arguments: { id: pages[0].id } });
  const item = (await detail.json()).result.structuredContent.sourceNote.attachments[0];
  assert.equal(item.fileName, "図 面.png");
  const original = await runtime.dispatchFetch(item.downloadUrl);
  assert.deepEqual(new Uint8Array(await original.arrayBuffer()), Uint8Array.of(4, 5, 6));
});

test("Apple NotesのPDFの原本と参照ページを保持し、OneNoteの階層と元セクションを返す", async () => {
  const documentToken = "local-document-test-token-".padEnd(32, "0");
  const pdf = Uint8Array.of(0x25, 0x50, 0x44, 0x46);
  const section = Uint8Array.of(5, 6, 7);
  let sectionReads = 0;
  const worker = new Miniflare(convertV4MiniflareOptions({
    ...workerOptions,
    bindings: { ...workerOptions.bindings, DOCUMENT_API_TOKEN: documentToken },
    async outboundService(request) {
      const url = new URL(request.url);
      assert.equal(url.origin, "http://127.0.0.1:8794");
      assert.equal(request.headers.get("authorization"), "Bearer " + documentToken);
      if (url.pathname === "/extract/pdf") {
        assert.deepEqual(new Uint8Array(await request.arrayBuffer()), pdf);
        return Response.json([
          { text: "会場マップ", location: { page: 1 } },
          { text: "予備ケーブルは受付の青い棚。", location: { page: 2 } },
        ]);
      }
      assert.equal(url.pathname, "/extract/one");
      assert.deepEqual(new Uint8Array(await request.arrayBuffer()), section);
      sectionReads += 1;
      return Response.json({ title: "施設情報", warningCount: 0, pages: Array.from({ length: 5 }, (_, i) => ({
        pageId: "page" + i,
        title: i === 0 ? "親ページ" : "子ページ" + i,
        level: i === 0 ? 1 : 2,
        text: i === 4 ? "正面入口は中庭の東。" : "別のページ",
        attachments: i === 4 ? [{ fileName: "案内.txt", data: "AQID" }] : [],
        missingAttachments: [],
      })) });
    },
  }));
  try {
    await migrate(worker);
    const apple = await uploadNoteExport("apple-notes", "Apple Notes.pdf", pdf, worker);
    assert.equal((await runNoteExport(apple.id, worker)).state, "complete");
    const archive = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
    await archive.add("見学ノート/建物/施設情報.one", new Uint8ArrayReader(section));
    const one = await uploadNoteExport("onenote", "notebook.zip", await archive.close(), worker);
    const partial = await runNoteExport(one.id, worker);
    assert.deepEqual([partial.state, partial.imported], ["queued", 4]);
    const result = await runNoteExport(one.id, worker);
    assert.deepEqual([result.state, result.imported, sectionReads], ["complete", 5, 1]);

    const call = async (name, args) => {
      const response = await worker.dispatchFetch(base + "/mcp", {
        method: "POST", headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args },
        }),
      });
      return (await response.json()).result.structuredContent;
    };
    const appleSearch = await call("search_originals", { query: "予備ケーブル" });
    const [pdfMatch] = appleSearch.results;
    assert.equal(pdfMatch.sourceNote.source, "apple-notes");
    assert.deepEqual(pdfMatch.location, { page: 2 });
    const pdfOriginal = await worker.dispatchFetch(pdfMatch.downloadUrl);
    assert.deepEqual(new Uint8Array(await pdfOriginal.arrayBuffer()), pdf);
    const oneSearch = await call("search_originals", { query: "中庭の東" });
    const [oneMatch] = oneSearch.results;
    assert.deepEqual(oneMatch.sourceNote.hierarchy, ["見学ノート", "建物", "施設情報", "親ページ"]);
    const { sourceNote } = await call("get_original", { id: oneMatch.id });
    const originalSection = await worker.dispatchFetch(sourceNote.sourceFile.downloadUrl);
    assert.deepEqual(new Uint8Array(await originalSection.arrayBuffer()), section);
    const attachment = await worker.dispatchFetch(sourceNote.attachments[0].downloadUrl);
    assert.deepEqual(new Uint8Array(await attachment.arrayBuffer()), Uint8Array.of(1, 2, 3));
  } finally {
    await worker.dispose();
  }
});

// 自動判定のテストでは、ZIPの外側の名前と内容を意図的に一致させない。
async function detectionZip(files) {
  const archive = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  for (const [path, body] of files) {
    await archive.add(path, typeof body === "string" ? new TextReader(body) : new Uint8ArrayReader(body));
  }
  return archive.close();
}

test("ZIPの中身で4形式を判定し、同じ履歴から取り込む", async () => {
  const documentToken = "local-document-test-token-".padEnd(32, "0");
  const pdf = "%PDF-1.7\n1 0 obj\n<</Creator (Notes) /Producer (macOS Quartz PDFContext)>>\nendobj\n"
    + "trailer\n<< /Info 1 0 R >>\n%%EOF";
  const one = Buffer.from("e4525c7b8cd8a74daeb15378d02996d300", "hex");
  const notion = await detectionZip([["見積 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.md", "# 見積\n一行目"]]);
  const keep = JSON.stringify({
    title: "備品", textContent: "予備品", createdTimestampUsec: 1, userEditedTimestampUsec: 2, isTrashed: false,
  });
  const worker = new Miniflare(convertV4MiniflareOptions({
    ...workerOptions, bindings: { ...workerOptions.bindings, DOCUMENT_API_TOKEN: documentToken },
    outboundService(request) {
      const url = new URL(request.url);
      assert.equal(url.origin, "http://127.0.0.1:8794");
      if (url.pathname === "/extract/pdf") return Response.json([{ text: "検証PDF", location: { page: 1 } }]);
      assert.equal(url.pathname, "/extract/one");
      return Response.json({ title: "見積", pages: [{
        pageId: "example", title: "案件", level: 1, text: "検証セクション", attachments: [], missingAttachments: [],
      }] });
    },
  }));
  try {
    await migrate(worker);
    for (const [source, entries] of [
      ["google-keep", [["Takeout/Keep/note.json", keep]]],
      ["notion", [["Export-test-Part-1.zip", notion]]],
      ["apple-notes", [["notes.pdf", pdf]]],
      ["onenote", [["book/section.one", one]]],
    ]) {
      const job = await uploadNoteExport("auto", "無関係な名前.zip", await detectionZip(entries), worker);
      assert.equal(job.source, "auto");
      const outcome = await runNoteExport(job.id, worker);
      assert.deepEqual([outcome.id, outcome.source, outcome.state, outcome.imported], [job.id, source, "complete", 1],
        JSON.stringify(outcome));
      assert.deepEqual(await runNoteExport(job.id, worker), outcome);
    }
  } finally {
    await worker.dispose();
  }
});

test("未判定ZIPと混在ZIPは保存したまま待機し、選んだ形式で再送なく取り込む", async () => {
  const entries = [["notes.md", "# 一般的なMarkdown\n自動判定とは別に確認する。"]];
  const pending = await uploadNoteExport("auto", "Notion.zip", await detectionZip(entries));
  const unknown = await runNoteExport(pending.id);
  assert.deepEqual([unknown.state, unknown.candidates, unknown.processed], ["needs_source", [], 0]);
  assert.equal((await runNoteExport(pending.id)).state, "needs_source");

  const mixed = await uploadNoteExport("auto", "mixed.zip", await detectionZip([
    ["Takeout/Keep/note.json", JSON.stringify({ title: "残すメモ", createdTimestampUsec: 4, userEditedTimestampUsec: 5 })],
    ["案件 bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.md", "# 案件\n混在するNotionのページ"],
  ]));
  const review = await runNoteExport(mixed.id);
  assert.deepEqual([review.state, review.candidates, review.imported], ["needs_source", ["google-keep", "notion"], 0]);
  const select = (id, format) => runtime.dispatchFetch(base + "/api/imports/" + id + "/run", {
    method: "POST", headers: { ...auth, "x-import-format": format },
  });
  assert.equal((await select(mixed.id, "apple-notes")).status, 400);
  const apple = await (await select(pending.id, "apple-notes")).json();
  assert.deepEqual([apple.id, apple.source, apple.state, apple.imported], [pending.id, "apple-notes", "complete", 1]);
  const result = await (await select(mixed.id, "google-keep")).json();
  assert.deepEqual([result.id, result.source, result.state, result.imported], [mixed.id, "google-keep", "complete", 1]);
  assert.equal((await select(mixed.id, "notion")).status, 409);
});
