import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { build } from "esbuild";

// Workerが配信するReactのコードとHeroUIのCSSをローカルで生成する。
const require = createRequire(import.meta.url);
const cliPackage = require.resolve("@tailwindcss/cli/package.json");
const { bin } = JSON.parse(await readFile(cliPackage, "utf8"));
const directory = "dist/web";
await mkdir(directory, { recursive: true });

// 公開されたコードと素材を識別できるよう、ソースと依存関係からビルド番号を作る。
const buildInputs = ["package.json", "package-lock.json", "scripts/build-web.mjs"];
for (const tree of ["src", "assets"]) {
  const files = await readdir(tree, { recursive: true, withFileTypes: true });
  buildInputs.push(...files.filter((file) => file.isFile()).map((file) => file.parentPath + "/" + file.name));
}
const fingerprint = createHash("sha256");
for (const file of buildInputs.sort()) {
  fingerprint.update(file).update("\0").update(await readFile(file)).update("\0");
}
const { version } = JSON.parse(await readFile("package.json", "utf8"));
await writeFile(directory + "/build-version.txt", "v" + version + "+" + fingerprint.digest("hex").slice(0, 12));

await build({
  entryPoints: ["src/web/app.jsx"],
  outfile: directory + "/app.js.txt",
  bundle: true,
  minify: true,
  platform: "browser",
  format: "esm",
  jsx: "automatic",
  loader: { ".svg": "text" },
  define: { "process.env.NODE_ENV": '"production"' },
});

// Androidの共有データを受け取るサービスワーカーを同梱する。
await build({
  entryPoints: ["src/web/share-worker.js"],
  outfile: directory + "/share-worker.js.txt",
  bundle: true,
  minify: true,
  platform: "browser",
  format: "iife",
});

// ChatGPTの会話内に表示する検索ウィジェットを配信用に同梱する。
await build({
  entryPoints: ["src/web/mcp-search-widget.js"],
  outfile: directory + "/mcp-search.js.txt",
  bundle: true,
  minify: true,
  platform: "browser",
  format: "esm",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": "'production'" },
  loader: { ".svg": "text", ".css": "text" },
});

// PDFの描画に必要なWorkerとフォントなどを同じオリジンから配信する。
const pdfDirectory = dirname(require.resolve("pdfjs-dist/package.json"));
const pdfAssets = await Promise.all([
  ["cmaps", /\.bcmap$|^LICENSE$/],
  ["standard_fonts", /\.(?:ttf|pfb)$|^LICENSE_/],
  ["iccs", /\.icc$|^LICENSE$/],
  ["wasm", /^(?!quickjs).*(?:\.wasm|_nowasm_fallback\.js)$|^LICENSE_(?!.*QUICKJS)/],
].map(async ([folder, names]) => {
  const files = (await readdir(resolve(pdfDirectory, folder))).filter((file) => names.test(file));
  return Promise.all(files.map(async (file) =>
    [folder + "/" + file, await readFile(resolve(pdfDirectory, folder, file), "base64")]));
}));
await Promise.all([
  writeFile(directory + "/pdf-worker.js.txt", await readFile(resolve(pdfDirectory, "build/pdf.worker.min.mjs"))),
  writeFile(directory + "/pdf-assets.json.txt", JSON.stringify(Object.fromEntries(pdfAssets.flat()))),
]);
const css = spawnSync(process.execPath, [
  resolve(dirname(cliPackage), bin.tailwindcss),
  "--input", "src/web/preview.css",
  "--output", "-",
  "--minify",
], { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" });
if (css.error) throw css.error;
if (css.status !== 0) process.exit(css.status ?? 1);

// ロゴの文字だけを収録したフォントとライセンスをCSSに同梱する。
const [brandFont, brandFontLicense] = await Promise.all([
  readFile(new URL("../assets/fonts/jost-mitamapokke.woff2", import.meta.url), "base64"),
  readFile(new URL("../assets/fonts/Jost-OFL.txt", import.meta.url), "utf8"),
]);
await writeFile(directory + "/app.css.txt", `${css.stdout}
/*! ${brandFontLicense.trim()} */
@font-face {
  font-family: "Jost";
  src: url("data:font/woff2;base64,${brandFont}") format("woff2");
  font-style: normal;
  font-weight: 400;
  font-display: swap;
}
`);
