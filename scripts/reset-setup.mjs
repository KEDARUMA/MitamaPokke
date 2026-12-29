import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

// 対象を指定した管理者にだけ、所有者登録を開き直すためのコードを発行する。
const { values } = parseArgs({
  options: {
    local: { type: "boolean" },
    remote: { type: "boolean" },
    config: { type: "string", default: "wrangler.self-hosted.jsonc" },
    env: { type: "string" },
  },
});
if (Boolean(values.local) === Boolean(values.remote)) {
  console.error("--local または --remote のどちらか一方で対象を指定してください。");
  process.exit(1);
}

// D1には照合用のハッシュだけを送り、新しいコードは実行した端末に返す。
const code = randomBytes(32).toString("hex");
const digest = createHash("sha256").update(code).digest("hex");
const wrangler = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
const result = spawnSync(process.execPath, [
  wrangler, "d1", "execute", "DB", values.local ? "--local" : "--remote", "--config", values.config,
  ...(values.env ? ["--env", values.env] : []),
  "--json", "--command", `UPDATE instance_setup SET reset_digest = '${digest}' WHERE singleton = 1 RETURNING singleton`,
], { encoding: "utf8", stdio: ["inherit", "pipe", "inherit"] });

if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
const [change] = JSON.parse(result.stdout);
if (!change?.success || change.results?.[0]?.singleton !== 1) {
  console.error("初期設定をリセットできませんでした。接続先とD1のマイグレーションを確認してください。");
  process.exit(1);
}
console.log("新しい初期設定コード");
console.log(code);
