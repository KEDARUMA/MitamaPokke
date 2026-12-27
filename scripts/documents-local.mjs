import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

// 原本の解析をローカルに閉じ、時間と入出力の大きさを制限する。
const MAX_BYTES = 8 * 1024 * 1024;
const PYTHON = process.env.DOCUMENT_PYTHON ?? ".venv/bin/python";
const PARSER = fileURLToPath(new URL("./extract-document.py", import.meta.url));
const ONENOTE = process.env.ONENOTE_PARSER ?? fileURLToPath(
  new URL("./onenote-parser/target/release/mitamapokke-onenote", import.meta.url),
);
const run = promisify(execFile);
const token = process.env.DOCUMENT_API_TOKEN;
if (!token || token.length < 32) throw new Error("DOCUMENT_API_TOKENを設定してください。");
const authorization = Buffer.from("Bearer " + token);
const pythonEnv = { ...process.env, PYTHONUTF8: "1" };
for (const name of ["DOCUMENT_API_TOKEN", "MEDIA_API_TOKEN", "POC_API_TOKEN", "DOWNLOAD_SIGNING_KEY", "WORKERS_AI_API_TOKEN"]) {
  delete pythonEnv[name];
}
await run(PYTHON, ["-c", "import pypdf, openpyxl, defusedxml"], { env: pythonEnv, timeout: 5_000 });

// ストリームの長さを確認し、個別の一時ファイルをパーサーに渡す。
async function extract(request, kind) {
  const buffers = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BYTES) return { status: 413 };
    buffers.push(chunk);
  }
  const directory = await mkdtemp(join(tmpdir(), "mitamapokke-document-"));
  try {
    const original = join(directory, kind === "one" ? "section.one" : "original");
    await writeFile(original, Buffer.concat(buffers), { mode: 0o600 });
    const { stdout } = await run(kind === "one" ? ONENOTE : PYTHON,
      kind === "one" ? [original] : [PARSER, kind, original], {
      env: pythonEnv, timeout: 12_000, killSignal: "SIGKILL", maxBuffer: 14 * 1024 * 1024,
    });
    return { status: 200, body: stdout };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

// ワーカーからの認証済みリクエストだけを受け取る。
let active = 0;
createServer({ requestTimeout: 25_000 }, async (request, response) => {
  const kind = /^\/extract\/(pdf|xlsx|one)$/.exec(request.url)?.[1];
  if (request.method !== "POST" || !kind) return response.writeHead(404).end();
  const provided = Buffer.from(request.headers.authorization ?? "");
  if (provided.length !== authorization.length || !timingSafeEqual(provided, authorization)) {
    return response.writeHead(401).end();
  }
  if (active >= 4) return response.writeHead(503).end();
  if (Number(request.headers["content-length"]) > MAX_BYTES) return response.writeHead(413).end();
  if (kind === "one" && !await access(ONENOTE, constants.X_OK).then(() => true, () => false)) {
    return response.writeHead(503).end();
  }
  active += 1;
  try {
    const { status, body } = await extract(request, kind);
    response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(body);
  } catch (error) {
    response.writeHead(error.code === 2 || (kind === "one" && typeof error.code === "number") ? 422 : 500).end();
  } finally {
    active -= 1;
  }
}).listen(8794, "127.0.0.1", () => console.log("mitamapokke documents: 127.0.0.1:8794"));
