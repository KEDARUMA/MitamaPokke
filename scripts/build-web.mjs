import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { build } from "esbuild";

// Workerが配信するReactのコードとHeroUIのCSSをローカルで生成する。
const require = createRequire(import.meta.url);
const cliPackage = require.resolve("@tailwindcss/cli/package.json");
const { bin } = JSON.parse(await readFile(cliPackage, "utf8"));
const directory = "dist/web";
await mkdir(directory, { recursive: true });
await build({
  entryPoints: ["src/web/app.jsx"],
  outfile: directory + "/app.js.txt",
  bundle: true,
  minify: true,
  platform: "browser",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
});
const css = spawnSync(process.execPath, [
  resolve(dirname(cliPackage), bin.tailwindcss),
  "--input", "src/web/preview.css",
  "--output", directory + "/app.css.txt",
  "--minify",
], { stdio: "inherit" });
if (css.error) throw css.error;
if (css.status !== 0) process.exit(css.status ?? 1);
