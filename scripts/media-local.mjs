import { execFile } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

// 短い原本だけを扱い、プレイリストとネットワークへのアクセスを拒否する。
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_SECONDS = 60;
const CLIP_SECONDS = 4;
const FORMATS = "mov,mp3,wav,ogg,flac,matroska,aac";
const run = promisify(execFile);
const token = process.env.MEDIA_API_TOKEN;
if (!token || token.length < 32) throw new Error("MEDIA_API_TOKENを設定してください。");
const authorization = Buffer.from("Bearer " + token);

// ffmpegとffprobeが端末で利用できることを起動時に確認する。
await Promise.all(["ffmpeg", "ffprobe"].map((program) => run(program, ["-version"])));

// 作業ファイルはリクエストごとに分離し、処理の成否にかかわらず削除する。
async function prepareMedia(request) {
  const directory = await mkdtemp(join(tmpdir(), "mitamapokke-media-"));
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > MAX_BYTES) return { status: 413 };
      chunks.push(chunk);
    }
    const input = join(directory, "original");
    await writeFile(input, Buffer.concat(chunks), { mode: 0o600 });
    const inputOptions = ["-protocol_whitelist", "file", "-format_whitelist", FORMATS];
    const { stdout } = await run("ffprobe", [
      "-v", "error", ...inputOptions,
      "-show_entries", "format=duration:stream=codec_type,duration,start_time:stream_disposition=attached_pic",
      "-of", "json", input,
    ], { timeout: 5_000, maxBuffer: 128 * 1024 });
    const info = JSON.parse(stdout);
    const duration = Number(info.format?.duration);
    if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_SECONDS) return { status: 422 };
    const options = ["-v", "error", "-nostdin", "-threads", "2", "-filter_threads", "1", ...inputOptions];
    const hasAudio = info.streams.some((stream) => stream.codec_type === "audio");
    const video = info.streams.find((stream) => stream.codec_type === "video" && !stream.disposition?.attached_pic);
    const clips = [];
    let wav = null;
    if (hasAudio) {
      const audio = join(directory, "speech.wav");
      await run("ffmpeg", [...options, "-i", input, "-map", "0:a:0", "-vn", "-t", String(duration),
        "-af", "aresample=async=1:first_pts=0",
        "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", audio], { timeout: 10_000 });
      wav = (await readFile(audio)).toString("base64");
    }
    if (video) {
      const videoDuration = Number(video.duration) + (Number(video.start_time) || 0);
      const videoEnd = videoDuration > 0 ? Math.min(duration, videoDuration) : duration;
      for (let start = 0; start < videoEnd; start += CLIP_SECONDS) {
        const end = Math.min(start + CLIP_SECONDS, videoEnd);
        const clip = join(directory, start + ".mp4");
        await run("ffmpeg", [...options, "-ss", String(start), "-i", input, "-map", "0:V:0",
          "-an", "-t", String(end - start),
          "-vf", "scale=320:320:force_original_aspect_ratio=decrease:force_divisible_by=2,fps=4:round=up",
          "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p", "-crf", "27",
          "-maxrate", "400k", "-bufsize", "400k", "-movflags", "+faststart", clip], { timeout: 8_000 });
        clips.push({ start, end, data: (await readFile(clip)).toString("base64") });
      }
    }
    return { status: 200, wav, clips };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

// 原本の分割・変換はローカルだけで実行し、処理数を制限する。
let active = 0;
createServer({ requestTimeout: 35_000 }, async (request, response) => {
  if (request.method !== "POST" || request.url !== "/prepare") return response.writeHead(404).end();
  const provided = Buffer.from(request.headers.authorization ?? "");
  if (provided.length !== authorization.length || !timingSafeEqual(provided, authorization)) {
    return response.writeHead(401).end();
  }
  if (active >= 4) return response.writeHead(503).end();
  if (Number(request.headers["content-length"]) > MAX_BYTES) return response.writeHead(413).end();
  active += 1;
  try {
    const result = await prepareMedia(request);
    response.writeHead(result.status, { "content-type": "application/json", "cache-control": "no-store" })
      .end(JSON.stringify(result));
  } catch {
    response.writeHead(500).end();
  } finally {
    active -= 1;
  }
}).listen(8793, "127.0.0.1", () => console.log("mitamapokke media: 127.0.0.1:8793"));
