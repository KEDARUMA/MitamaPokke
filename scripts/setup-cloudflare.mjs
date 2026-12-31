import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs, stripVTControlCharacters, styleText } from "node:util";
import { webOAuthProviders } from "../src/web-oauth-providers.js";
import { languages } from "../src/locale.js";
import { checkIphoneSigning, setupIphoneSharing, verifyIphoneShareOrigin as verifyWorkerOrigin } from "./setup-iphone-sharing.mjs";

// セットアップ用の設定とシークレットは既存のWrangler設定から独立させる。
const root = fileURLToPath(new URL("../", import.meta.url));
const directory = join(root, ".wrangler", "cloudflare-setup");
const stateFile = join(directory, "state.json");
const secretsFile = join(directory, "secrets.json");
const cf = join(root, "node_modules", "cf", "bin", "cf");
const scopes = [
  "user:read", "account:read", "d1:write", "workers:write", "workers_scripts:write", "workers_routes:write",
  "workers-r2.write", "vectorize:write", "access-org.read", "access-idp.read", "access-idp.write",
  "access-app.read", "access-app.write", "access-policy.read", "access-policy.write", "access:write",
];
// 反映待ちは各工程で最大5分とし、定期的に待機時間を知らせる。
const propagationWaitMinutes = 5;
const propagationPollIntervalMs = 10000;
const propagationProgressIntervalMs = 30000;

// API操作の失敗と、Cloudflareで反映待ちの状態を区別する。
class PropagationPending extends Error {}

// Cloudflare CLIのログインは専用プロファイルを使い、既存環境の認証変数を引き継がない。
const childEnv = {
  ...process.env, DO_NOT_TRACK: "1", WRANGLER_SEND_METRICS: "false", CLOUDFLARE_API_TOKEN: "",
  CLOUDFLARE_API_KEY: "", CLOUDFLARE_EMAIL: "", CLOUDFLARE_ACCOUNT_ID: "", CLOUDFLARE_ZONE_ID: "",
};
delete childEnv.CLOUDFLARE_AUTH_PROFILE;
delete childEnv.CLOUDFLARE_CLIENT_ID;
delete childEnv.CLOUDFLARE_API_BASE_URL;
delete childEnv.WRANGLER_API_ENVIRONMENT;

// セットアップ自身が表示する文言を起動コマンドの言語に合わせる。
function message(japanese, english) {
  return language === "en" ? english : japanese;
}

// 絵文字と横線で工程を区切り、対応する端末では見出しを太字にする。
function section(icon, japanese, english, stream = process.stdout) {
  const title = `━━━━ ${icon} ${message(japanese, english)} ━━━━`;
  stream.write("\n" + styleText("bold", title, { stream }) + "\n\n");
}

// ブラウザーに入力するコードの直前に短い案内を表示する。
function showBrowserCodeInstructions() {
  console.log("\n" + message(
    "✏️これから開くページに次のコードを入力してください。",
    "✏️ Enter the following code on the page you're about to open.",
  ));
  console.log("\n🔢 " + message("コード", "Code"));
}

// 反映状況の読み取りだけを繰り返し、準備が整い次第、次の手順へ進む。
async function waitForPropagation(isReady, japanese, english) {
  if (await isReady()) return;

  const started = performance.now();
  const deadline = started + propagationWaitMinutes * 60000;
  let nextProgress = started + propagationProgressIntervalMs;
  console.log("⏳ " + message(
    `ただいま${japanese}の反映を待っています。確認は最大${propagationWaitMinutes}分で、反映され次第、自動で次に進みます。`,
    `Waiting for ${english} to become active. Setup will check for up to ${propagationWaitMinutes} minutes and continue automatically when it is ready.`,
  ));

  while (performance.now() < deadline) {
    await delay(Math.min(propagationPollIntervalMs, Math.max(0, deadline - performance.now())));
    if (performance.now() >= deadline) break;
    if (await isReady()) {
      console.log("✅ " + message(`${japanese}の反映を確認しました。`, `Verified ${english}.`));
      return;
    }
    const now = performance.now();
    if (now >= nextProgress && now < deadline) {
      const remaining = Math.ceil((deadline - now) / 1000);
      const minutes = Math.floor(remaining / 60);
      const seconds = remaining % 60;
      console.log("⏳ " + message(
        `${japanese}は反映待ちです。待機時間は残り約${minutes}分${seconds}秒です。`,
        `Still waiting for ${english}. About ${minutes}m ${seconds}s left in the wait window.`,
      ));
      nextProgress = now + propagationProgressIntervalMs;
    }
  }

  throw new PropagationPending(message(
    `${japanese}はまだ反映待ちです。進捗は保存されています。時間をおいて同じコマンドを実行すると続きから再開します。`,
    `${english} is still pending. Your progress is saved. Run the same command later to resume.`,
  ));
}

// 中断時は子プロセスを停止してから、終了時のロック解除を行う。
function stop(exitCode) {
  if (stopping) return;
  stopping = exitCode;
  const japanese = "セットアップを中断しました。同じコマンドで再開できます。";
  const english = "Setup canceled. Run the same command to resume.";
  console.error("\n🛑 " + message(japanese, english));
  const child = runningChild;
  if (!child) process.exit(exitCode);
  child.kill("SIGTERM");
  setTimeout(() => {
    if (runningChild === child) child.kill("SIGKILL");
  }, 1000).unref();
}

// ログインやデプロイの待機中も親プロセスで中断を受け付ける。
async function runInTerminal(command, args, { cwd, env, input = "inherit", shell = false, onLine } = {}) {
  const code = await new Promise((resolve, reject) => {
    const output = onLine ? "pipe" : "inherit";
    const child = spawn(command, args, { cwd, env, shell, stdio: [input, output, output] });
    runningChild = child;
    if (onLine) {
      for (const stream of [child.stdout, child.stderr]) {
        createInterface({ input: stream }).on("line", onLine);
      }
    }
    child.once("error", reject);
    child.once("close", (status, signal) => {
      runningChild = null;
      if (stopping || signal === "SIGINT") process.exit(stopping || 130);
      resolve(status);
    });
  });
  return code === 0;
}

// 発行されたコードを表示し、認証の待ち時間を選んだ言語で案内する。
function showAuthorizationLine(line) {
  const text = stripVTControlCharacters(line).trim();
  if (!text || /^(?:🍊☁️\s*cf\b|─+$|●\s+Tip:)/u.test(text)) return;

  const deadline = text.match(/^You have (?:(\d+) minutes?(?: and )?)?(?:(\d+) seconds?)? to approve this request\.$/);
  if (deadline) {
    const [, minutes, seconds] = deadline;
    const duration = (minutes ? minutes + "分" : "") + (seconds ? seconds + "秒" : "");
    console.log("⏳ " + message(`${duration}以内にブラウザで承認してください。`, text));
    return;
  }

  console.log(text === "Attempting to login via OAuth Device Authorization Grant..."
    ? message("Cloudflareの認証コードを取得しています。", "Requesting a Cloudflare authorization code.")
    : text);
}

// 文字入力を求める間だけreadlineを使い、子プロセスの待機中は端末を解放する。
async function ask(question, signal) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const inputEnded = new AbortController();
  prompt.on("SIGINT", () => {
    prompt.close();
    stop(130);
  });
  prompt.once("close", () => inputEnded.abort());
  const questionSignal = signal ? AbortSignal.any([signal, inputEnded.signal]) : inputEnded.signal;
  try {
    return await prompt.question("⌨️ " + question + ": ", { signal: questionSignal });
  } catch (error) {
    if (inputEnded.signal.aborted) stop(130);
    throw error;
  } finally {
    prompt.close();
  }
}

// 利用者の同意があれば、OSの既定のブラウザーで表示したURLを開く。
async function offerBrowser(url, signal) {
  console.log("\n🔗 URL\n" + url);
  const question = message("ブラウザーで開きますか？ [Y/n]", "Open in your browser? [Y/n]");
  for (;;) {
    const choice = (await ask(question, signal)).trim().toLowerCase();
    if (["n", "no", "いいえ"].includes(choice) || signal?.aborted) return;
    if (["", "y", "yes", "はい"].includes(choice)) break;
    console.log(message("はい、またはいいえで答えてください。", "Enter yes or no."));
  }
  const openers = {
    darwin: ["/usr/bin/open", url],
    win32: ["rundll32.exe", "url.dll,FileProtocolHandler", url],
    linux: ["xdg-open", url],
  };
  const failed = () => console.error(message(
    "ブラウザーを起動できませんでした。上に表示したURLを開いてください。",
    "Could not open the browser. Open the URL shown above.",
  ));
  const opener = openers[process.platform];
  if (!opener) {
    failed();
    return;
  }
  const [command, ...args] = opener;
  await new Promise((resolve) => {
    const browser = spawn(command, args, { stdio: "ignore", detached: true, windowsHide: true });
    // 起動コマンドの初期エラーを表示し、ブラウザー本体が閉じるのは待たない。
    const timer = setTimeout(resolve, 1000);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    browser.once("error", () => {
      failed();
      done();
    });
    browser.once("exit", (status) => {
      if (status !== 0) failed();
      done();
    });
    browser.unref();
  });
}

// 発行済みのコードを表示してから認証URLを開くか確認し、認証終了時に確認を閉じる。
async function authorizeCloudflare() {
  const authorizationEnded = new AbortController();
  let authorizationUrl;
  let browserPrompt;
  try {
    return await runInTerminal(process.execPath, [cf, "auth", "create", state.profile, "--no-browser", "--scopes", ...scopes], {
      cwd: directory, env: childEnv, input: "ignore",
      onLine(line) {
        const text = stripVTControlCharacters(line).trim();
        if (text === "To authorize cf, please visit:") return;
        if (/^(?:●\s+)?To use this profile in a directory, run:$/.test(text)
            || text === "cf auth activate " + state.profile) return;
        if (text === "and enter the code:") {
          showBrowserCodeInstructions();
          return;
        }
        if (text === "Successfully logged in.") {
          console.log("\n✅ " + message("Cloudflareの認証が完了しました。", "Signed in to Cloudflare."));
          return;
        }
        if (text === "https://dash.cloudflare.com/oauth2/device/verify") {
          authorizationUrl = text;
          return;
        }
        showAuthorizationLine(line);
        if (authorizationUrl && !browserPrompt && text.endsWith(" to approve this request.")) {
          browserPrompt = offerBrowser(authorizationUrl, authorizationEnded.signal).catch((error) => {
            if (!authorizationEnded.signal.aborted) console.error(error.message);
          });
        }
      },
    });
  } finally {
    authorizationEnded.abort();
    await browserPrompt;
  }
}

// JSON応答は内部で処理し、APIトークンやコマンド引数を出力しない。
function cfCommand(args) {
  const result = spawnSync(process.execPath, [cf, ...args, "--profile", state.profile], {
    cwd: directory, env: childEnv, encoding: "utf8", maxBuffer: 4 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) throw result.error;
  if (result.signal === "SIGINT") stop(130);
  const operation = args.slice(0, 3).join(" ");
  let response;
  try {
    const errorLine = result.stderr?.trim().split("\n").findLast((line) => line.startsWith('{"error":'));
    response = JSON.parse(errorLine || result.stdout || "null");
  } catch {
    throw new Error(message(
      `Cloudflare CLIの応答を読み取れませんでした（${operation}）。`,
      `Could not read the Cloudflare CLI response (${operation}).`,
    ));
  }
  if (result.status !== 0 || response?.error) {
    const summary = message(`Cloudflare CLIが停止しました（${operation}）。`, `Cloudflare CLI failed (${operation}).`);
    const detail = response?.error?.message;
    const error = new Error(detail ? summary + "\n" + detail : summary);
    error.details = response?.error;
    throw error;
  }
  return response;
}

// 再実行で名前やセットアップコードが変わらないよう、進捗を原子的に保存する。
function saveState() {
  writeFileSync(stateFile + ".tmp", JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
  renameSync(stateFile + ".tmp", stateFile);
}

// Cloudflareの応答に配列がなければ、空扱いでリソースを重複作成せず停止する。
function items(response, key) {
  const values = Array.isArray(response) ? response : response?.[key];
  if (!Array.isArray(values)) throw new Error(message(
    `Cloudflareの一覧（${key}）の形式を確認できません。`,
    `Unexpected format for the Cloudflare list (${key}).`,
  ));
  return values;
}

// テンプレートへ渡すパラメーターを構造化し、コマンド行のシェル展開を通さない。
function body(values) {
  return ["--body", JSON.stringify(values)];
}

// OAuthログインの完了後に、対象アカウントを本人が確認する。
async function selectAccount() {
  section("🔑", "Cloudflareへのログイン", "Sign in to Cloudflare");
  if (!state.profileCreated || options.reauthenticate) {
    const authorized = await authorizeCloudflare();
    if (!authorized) throw new Error(message(
      "Cloudflareの権限承認が完了しませんでした。",
      "Cloudflare authorization did not complete.",
    ));
    state.profileCreated = true;
    saveState();
  } else {
    console.log(message("保存済みのログインを確認します。", "Checking the saved Cloudflare login."));
  }
  const identity = cfCommand(["auth", "whoami", "--json"]);
  if (!identity?.authenticated || identity.tokenValid === false || !identity.email || !Array.isArray(identity.accounts)) {
    throw new Error(message(
      "Cloudflareのログインを確認できません。npm run setup:cloudflare-ja -- --reauthenticate で再認証してください。",
      "Could not verify your Cloudflare login. Run npm run setup:cloudflare -- --reauthenticate to sign in again.",
    ));
  }
  const accounts = identity.accounts.filter(({ id }) => /^[a-f0-9]{32}$/.test(id));
  const email = identity.email.trim().toLowerCase();
  section("☁️", "デプロイ先のCloudflareアカウント", "Cloudflare deployment account");
  console.log(message(`ログイン中のCloudflareユーザー ${email}`, `Signed in to Cloudflare as ${email}`));
  if (state.accountId) {
    const account = accounts.find(({ id }) => id === state.accountId);
    if (state.owner !== email || !account) {
      throw new Error(message(
        "以前と同じCloudflareユーザーとアカウントでログインしてください。",
        "Sign in with the same Cloudflare user and account you used before.",
      ));
    }
    console.log(message(`前回選んだアカウント ${account.name} で続けます。`, `Continuing with your previous selection, ${account.name}.`));
    return state.accountId;
  }
  if (!accounts.length) throw new Error(message(
    "セットアップ先のCloudflareアカウントが見つかりません。",
    "No Cloudflare account is available for setup.",
  ));
  for (const [index, account] of accounts.entries()) console.log(`${index + 1}. ${account.name}`);
  const choice = (await ask(message(
    "セットアップ先の番号を入力",
    "Enter the number of the account to deploy to",
  ))).trim();
  const account = /^[1-9]\d*$/.test(choice) ? accounts[Number(choice) - 1] : undefined;
  if (!account) throw new Error(message(
    "Cloudflareアカウントの番号を確認してください。",
    "Enter a Cloudflare account number from the list.",
  ));
  state.accountId = account.id;
  state.owner = email;
  saveState();
  return account.id;
}

// 課金同意やプラン変更はCloudflareの画面で本人が行う。
async function checkRequirements() {
  section("☁️", "Cloudflareサービスの確認", "Check Cloudflare services");
  console.log(message("Zero Trust FreeとR2 Standardが使えるか確認します。", "Checking whether Zero Trust Free and R2 Standard are available."));
  for (const [icon, step, args, url, missing] of [
    ["🛡️", "Zero Trust Free", ["zero-trust", "organization", "get"], "/one", /not found|not enabled|not configured|no organization|subscription|onboard|404/i],
    ["📦", "R2 Standard", ["r2", "buckets", "list", "--per-page", "1"], "/r2/overview", /10042|not enabled|subscription|billing|payment/i],
  ]) {
    try {
      cfCommand(args);
    } catch (error) {
      if (!missing.test(JSON.stringify(error.details ?? error.message))) throw error;
      section(icon, `${step}の有効化`, `Enable ${step}`);
      console.log(message(`Cloudflareで${step}を有効化してください。`, `Enable ${step} in Cloudflare.`));
      console.log("⚠️ " + message(
        "有料プランが必要と表示された場合は、ここで中止してください。",
        "If Cloudflare requires a paid plan, press Ctrl+C here to stop.",
      ));
      await offerBrowser(`https://dash.cloudflare.com/${state.accountId}${url}`);
      await ask(message("有効化できたらEnterを押してください", "Press Enter once it is enabled"));
      cfCommand(args);
    }
  }
}

// このセットアップの名前で作成したD1、R2、Vectorizeだけを再利用する。
async function provisionData() {
  section("🗄️", "D1データベースの準備", "Prepare the D1 database");
  console.log(message("データを保存するデータベースを確認します。", "Checking the database that will store your data."));
  const databases = items(cfCommand(["d1", "list", "--name", state.name]), "databases");
  const database = databases.find(({ name }) => name === state.name)
    ?? cfCommand(["d1", "create", ...body({ name: state.name })]);
  if (!database?.uuid) throw new Error(message("D1のIDを確認できません。", "Could not verify the D1 database ID."));
  section("📦", "R2バケットの準備", "Prepare the R2 bucket");
  console.log(message("添付ファイルの保存先を確認します。", "Checking storage for attachments."));
  const buckets = items(cfCommand(["r2", "buckets", "list", "--name-contains", state.name]), "buckets");
  if (!buckets.some(({ name }) => name === state.name)) {
    cfCommand(["r2", "buckets", "create", "--name", state.name, "--storage-class", "Standard"]);
  }
  section("🔎", "Vectorize索引の準備", "Prepare the Vectorize index");
  console.log(message("意味検索に使う索引を確認します。", "Checking the index used for semantic search."));
  const indexes = items(cfCommand(["vectorize", "list"]), "indexes");
  const index = indexes.find(({ name }) => name === state.name)
    ?? cfCommand(["vectorize", "create", ...body({ name: state.name, config: { dimensions: 256, metric: "cosine" } })]);
  if (index?.config?.dimensions !== 256 || index.config.metric !== "cosine") {
    throw new Error(message(
      "Vectorize索引の次元と距離尺度を確認してください。",
      "Check the dimensions and distance metric of the Vectorize index.",
    ));
  }
  const listMetadata = () => items(cfCommand(["vectorize", "metadata-indexes", "list", "--index-name", state.name]), "metadataIndexes");
  const hasMetadata = () => listMetadata().some(({ propertyName, indexType }) => (
    propertyName === "original_id" && indexType?.toLowerCase() === "string"
  ));
  if (!hasMetadata()) {
    if (!state.metadataRequested) {
      cfCommand(["vectorize", "metadata-indexes", "create", state.name, "--property-name", "original_id", "--index-type", "string"]);
      state.metadataRequested = true;
      saveState();
    }
    await waitForPropagation(hasMetadata, "Vectorizeのメタデータ索引", "the Vectorize metadata index");
  }
  section("🗄️", "D1マイグレーション", "Apply D1 migrations");
  console.log(message("アプリに必要なテーブルを準備します。", "Preparing the database tables MITAMA POKKE needs."));
  cfCommand(["d1", "migrations", "apply", database.uuid, "--dir", join(root, "migrations")]);
  state.databaseId = database.uuid;
  saveState();
}

// 再実行では現在のビルド成果物を前回の配信内容と照合する。
async function buildWorker() {
  section("🛠️", "MITAMA POKKEのビルド", "Build MITAMA POKKE");
  const built = await runInTerminal(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"], {
    cwd: root, shell: process.platform === "win32",
  });
  if (!built) throw new Error(message("MITAMA POKKEのビルドが完了しませんでした。", "The MITAMA POKKE build failed."));
  const file = join(root, "dist", "server", "index.js");
  return { file, digest: createHash("sha256").update(readFileSync(file)).digest("hex") };
}

// 単一のバージョンが配信中のときだけ、前回のデプロイとの同一性を判定する。
function activeWorkerVersion() {
  const [deployment] = items(cfCommand(["workers", "deployments", "list", "--worker", state.name]), "deployments");
  const versions = deployment?.versions;
  const [version] = Array.isArray(versions) ? versions : [];
  return versions?.length === 1 && version?.percentage === 100 && typeof version.version_id === "string"
    ? version.version_id : null;
}

// 公開済みのD1にも、Workerの変更と独立して未適用の移行を適用する。
function updateExistingDatabase() {
  const args = [state.databaseId, "--dir", join(root, "migrations")];
  const pending = items(cfCommand(["d1", "migrations", "list", ...args]), "migrations");
  if (!pending.length) return;
  section("🗄️", "既存データベースの更新", "Update the existing database");
  cfCommand(["d1", "migrations", "apply", ...args]);
}

// 現行のビルド成果物を使い、Workers AIはデプロイ先のバインディングで接続する。
async function deployWorker(providers, cloudflareId, bundle, previousVersion = null) {
  section("📥", "インポート用キューの準備", "Prepare the import queue");
  const queueName = state.name + "-imports";
  const queues = items(cfCommand(["queues", "list", "--name", queueName]), "queues");
  if (!queues.some(({ queue_name: name }) => name === queueName)) {
    cfCommand(["queues", "create", ...body({ queue_name: queueName, settings: { message_retention_period: 86400 } })]);
  }
  const { accountId, name, databaseId } = state;
  const mcpOAuthIdps = Object.fromEntries([["cloudflare", cloudflareId], ...providers.map(({ key, id }) => [key, id])]);
  copyFileSync(bundle.file, join(directory, "worker.mjs"));
  const { devDependencies: { wrangler } } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  writeFileSync(join(directory, "package.json"), JSON.stringify({ private: true, type: "module", devDependencies: { wrangler } }) + "\n");
  const modules = join(directory, "node_modules");
  if (!existsSync(modules)) symlinkSync(join(root, "node_modules"), modules, "junction");
  writeFileSync(join(directory, "cloudflare.config.ts"), `
import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
  accountId: ${JSON.stringify(accountId)},
  worker: {
    name: ${JSON.stringify(name)},
    entrypoint: "./worker.mjs",
    compatibilityDate: "2026-12-22",
    workersDev: true,
    previewUrls: false,
    env: {
      DB: bindings.d1({ id: ${JSON.stringify(databaseId)}, name: ${JSON.stringify(name)} }),
      ORIGINALS: bindings.r2({ name: ${JSON.stringify(name)} }),
      VECTORIZE: bindings.vectorize({ name: ${JSON.stringify(name)} }),
      IMPORT_QUEUE: bindings.queue({ name: ${JSON.stringify(queueName)} }),
      AI: bindings.ai(),
      AUTH_MODE: bindings.text("cloudflare-access"),
      OWNER_LOGIN_CHOICES: bindings.text("1"),
      WEB_OAUTH_PROVIDERS: bindings.text(${JSON.stringify(providers.map(({ key }) => key).join(","))}),
      MCP_OAUTH_IDPS: bindings.text(${JSON.stringify(JSON.stringify(mcpOAuthIdps))}),
      VECTORIZE_READS: bindings.text("1"),
    },
    triggers: [
      triggers.scheduled({ schedule: "* * * * *" }),
      triggers.queue({ name: ${JSON.stringify(queueName)}, maxBatchSize: 1, maxBatchTimeout: 1, maxRetries: 12, retryDelay: 60 }),
    ],
  },
});
`);
  const hasSecrets = existsSync(secretsFile);
  if (!hasSecrets && state.host) throw new Error(message(
    "既存環境のシークレットを復元してから再実行してください。",
    "Restore the existing deployment secrets before trying again.",
  ));
  const secrets = hasSecrets
    ? JSON.parse(readFileSync(secretsFile, "utf8"))
    : {
      ACCESS_OWNER_EMAIL: state.owner,
      INITIAL_SETUP_CODE: randomBytes(32).toString("hex"),
      DOWNLOAD_SIGNING_KEY: randomBytes(32).toString("hex"),
    };
  const needsWebSecret = !secrets.WEB_AUTH_SECRET;
  const needsIphoneSecret = options["iphone-share"] && !secrets.IPHONE_SHARE_INGEST_TOKEN;
  if (needsWebSecret || needsIphoneSecret) {
    if (needsWebSecret) secrets.WEB_AUTH_SECRET = randomBytes(32).toString("hex");
    if (needsIphoneSecret) secrets.IPHONE_SHARE_INGEST_TOKEN = randomBytes(32).toString("hex");
    writeFileSync(secretsFile + ".tmp", JSON.stringify(secrets, null, 2) + "\n", { mode: 0o600 });
    renameSync(secretsFile + ".tmp", secretsFile);
  }
  section("🚀", "Workerのデプロイ", "Deploy the Worker");
  console.log(message(
    "Workerをデプロイします。workers.devの初回登録が表示された場合は、希望する名前を指定してください。",
    "Deploying the Worker. If asked to register a workers.dev subdomain, enter the name you want.",
  ));
  const deployed = await runInTerminal(process.execPath, [cf, "deploy", "--no-provision", "--secrets-file",
    secretsFile, "--profile", state.profile], { cwd: directory, env: childEnv });
  if (!deployed) throw new Error(message("Workerをデプロイできませんでした。", "Could not deploy the Worker."));
  const worker = cfCommand(["workers", "get", name]);
  const url = worker?.subdomain?.url;
  const host = URL.canParse(url) ? new URL(url) : null;
  if (!host || host.protocol !== "https:" || !host.hostname.startsWith(name + ".") || !host.hostname.endsWith(".workers.dev")
      || (state.host && host.hostname !== state.host)) {
    throw new Error(message("デプロイしたWorkerの公開URLを確認できません。", "Could not verify the deployed Worker's public URL."));
  }
  let version;
  await waitForPropagation(() => {
    version = activeWorkerVersion();
    return Boolean(version && version !== previousVersion);
  }, "Workerの新しいバージョン", "the new Worker version");
  state.host = host.hostname;
  state.workerVersion = version;
  state.workerBuildDigest = bundle.digest;
  state.ownerLoginDeployed = true;
  state.ownerOAuthLinkingDeployed = true;
  state.backgroundImportsDeployed = true;
  state.libraryRevisionDeployed = true;
  state.notePinsDeployed = true;
  if (secrets.IPHONE_SHARE_INGEST_TOKEN) state.iphoneSharingDeployed = true;
  state.mcpOAuthCloudflareId = cloudflareId;
  state.webOAuthProviderBindings = providers.map(({ key, id }) => [key, id]);
  saveState();
}

// 同じ宛先に別のAccessアプリがある場合は上書きしない。
function ensureAccessApplication(name, domain, options, previousDomain, previousName = name) {
  const cmd = ["zero-trust", "access", "applications"];
  const matchesDomain = (entry, uri) => entry.domain === uri || entry.destinations?.some((destination) => destination.uri === uri);
  const destinations = (options.destinations ?? [{ uri: domain }]).map(({ uri }) => uri);
  const listAt = (uri) => items(cfCommand([...cmd, "list", "--domain", uri, "--exact"]), "applications")
    .filter((entry) => matchesDomain(entry, uri));
  const existing = [...new Map(destinations.flatMap(listAt).map((entry) => [entry.id, entry])).values()];
  const previousDomains = [previousDomain].flat().filter(Boolean);
  const legacy = previousDomains.flatMap((uri) => listAt(uri).filter((entry) =>
    entry.domain === uri && entry.name === previousName
    && (previousName === name || entry.allowed_idps?.[0] === options.allowed_idps[0])));
  const candidates = [...new Map([...existing, ...legacy].map((entry) => [entry.id, entry])).values()];
  if (candidates.length > 1 || candidates.some((entry) => entry.name !== name && !legacy.some(({ id }) => id === entry.id))) {
    throw new Error(message(`既存のAccessアプリの設定を確認してください（${domain}）。`, `Check existing Access applications for ${domain}.`));
  }
  const [app] = candidates;
  if (!app) {
    return cfCommand([...cmd, "create", ...body({ type: "self_hosted", name, domain, ...options })]);
  }
  const details = cfCommand([...cmd, "get", app.id]);
  const [policy] = details.policies ?? [];
  const [expected] = options.policies;
  const [rule] = policy?.include ?? [];
  const linkingIdp = expected.include[0]?.login_method?.id;
  const ownedIdp = details.allowed_idps?.length === 1 && details.allowed_idps[0] === options.allowed_idps?.[0];
  const previousOwnerRule = linkingIdp && rule?.email?.email?.toLowerCase() === state.owner
    && policy?.require?.length === 1 && policy.require[0]?.login_method?.id === linkingIdp
    && !policy.exclude?.length;
  const configured = expected.decision === "bypass" ? Boolean(rule?.everyone)
    : ownedIdp
      && details.auto_redirect_to_identity === true
      && (linkingIdp ? rule?.login_method?.id === linkingIdp || previousOwnerRule
        : rule?.email?.email?.toLowerCase() === state.owner)
      && (expected.require ?? []).every(({ login_method }) =>
        policy?.require?.some((requirement) => requirement.login_method?.id === login_method.id))
      && (!options.oauth_configuration || (details.oauth_configuration?.enabled === true
        && details.oauth_configuration.dynamic_client_registration?.enabled === true
        && options.oauth_configuration.dynamic_client_registration.allowed_uris.every((uri) =>
          details.oauth_configuration.dynamic_client_registration.allowed_uris?.includes(uri))));
  const previouslyManaged = previousDomains.includes(details.domain);
  const hasPreviousName = previouslyManaged && details.name === previousName;
  if ((details.name !== name && !hasPreviousName) || details.type !== "self_hosted" || details.policies?.length !== 1
      || policy.decision !== expected.decision || policy.include?.length !== 1 || !configured) {
    throw new Error(message(
      `既存のAccessアプリの設定を確認してください（${domain}）。`,
      `Check the settings of the existing Access application (${domain}).`,
    ));
  }
  const stillProtectsPrevious = previousDomains.some((uri) => matchesDomain(details, uri));
  const sameDestinations = destinations.every((uri) => matchesDomain(details, uri)) && !stillProtectsPrevious;
  if (sameDestinations && !previousOwnerRule) return details;
  const hasOtherDestinations = details.destinations?.some(({ uri }) =>
    !destinations.includes(uri) && !previousDomains.includes(uri));
  // 旧設定は同じAccessアプリの宛先だけを切り替え、OAuthクライアントを維持する。
  if ((previousOwnerRule || previouslyManaged) && !hasOtherDestinations) {
    cfCommand([...cmd, "update", app.id, ...body({
      ...details, name, domain, destinations: options.destinations ?? [{ type: "public", uri: domain }],
      policies: [{
        ...expected, id: policy.id, precedence: policy.precedence, exclude: policy.exclude,
        require: previousOwnerRule ? [] : policy.require,
        session_duration: policy.session_duration,
      }],
    })]);
    return details;
  }
  throw new Error(message(`既存のAccessアプリの宛先を確認してください（${domain}）。`, `Check the existing Access application destinations for ${domain}.`));
}

// 401応答だけでなく、OAuthクライアントが使う保護対象メタデータも確認する。
async function hasOAuthDiscovery(response, origin, headers, signal) {
  const metadata = response?.headers.get("www-authenticate")?.match(/resource_metadata="([^"]+)"/)?.[1];
  const url = URL.parse(metadata);
  if (response?.status !== 401 || url?.origin !== origin) return false;
  try {
    const discovery = await fetch(url, { redirect: "manual", headers, signal });
    const data = await discovery.json();
    return discovery.ok && data.authorization_servers?.length > 0;
  } catch {
    return false;
  }
}

// アカウントで登録済みの外部IdPだけを、種類ごとに一つ選ぶ。
function configuredWebProviders(identityProviders) {
  const available = identityProviders.filter(({ id }) => typeof id === "string")
    .sort((first, second) => first.id.localeCompare(second.id));
  const previousBindings = new Map(state.webOAuthProviderBindings ?? []);
  return webOAuthProviders.flatMap((definition) => {
    const preferredId = definition.key === "google-workspace" && state.legacyWorkspace
      ? state.legacyWorkspace.id : previousBindings.get(definition.key);
    const candidates = available.filter(({ type }) => type === definition.type);
    const registered = candidates.find(({ id }) => id === preferredId) ?? candidates[0];
    return registered ? [{ ...definition, id: registered.id }] : [];
  });
}

// 旧版がGoogleの入口に使っていたWorkspaceを、専用の入口へ移すために記録する。
function rememberLegacyWorkspace(identityProviders) {
  if (!state.host || state.webOAuthProviderBindings || state.legacyWorkspace) return;
  const previous = identityProviders.find(({ id, type }) => type === "google-apps" && state.webOAuthProviderIds?.includes(id));
  if (!previous) return;
  const result = cfCommand(["d1", "query", state.databaseId, ...body({
    sql: "SELECT auth_generation FROM instance_owner WHERE oauth_provider = 'google'",
  })]);
  const rows = Array.isArray(result) ? result[0]?.results : result?.results;
  if (!Array.isArray(rows)) throw new Error(message("以前のGoogleログイン設定を確認できません。", "Could not verify the previous Google login setting."));
  state.legacyWorkspace = { id: previous.id, generation: rows[0]?.auth_generation };
  saveState();
}

// セットアップとMCPで同じCloudflare認証プロバイダーを使う。
function cloudflareIdentityProvider(identityProviders) {
  const cmd = ["zero-trust", "identity-providers"];
  const provider = identityProviders.find(({ type, config }) => type === "cloudflare" && config?.restrict_to_account_members === true)
    ?? cfCommand([...cmd, "create", ...body({ name: "Cloudflare", type: "cloudflare", config: { restrict_to_account_members: true } })]);
  if (!provider?.id) throw new Error(message(
    "Cloudflareのログイン方式を確認できません。",
    "Could not verify the Cloudflare identity provider.",
  ));
  return provider;
}

// /mcp を使っている別のアプリがあれば、管理者用アプリを移す前に停止する。
function findMcpAccessApplication(cmd, name, domain) {
  const entries = items(cfCommand([...cmd, "list", "--domain", domain, "--exact"]), "applications")
    .filter((app) => app.name !== state.name
      && (app.domain === domain || app.destinations?.some(({ uri }) => uri === domain)));
  if (entries.length > 1 || entries.some((app) => app.name !== name || app.type !== "self_hosted")) {
    throw new Error(message("既存のMCP用Accessアプリを確認してください。", "Check the existing Access application for MCP."));
  }
  return entries[0];
}

// 初期設定で選んだ方式だけをAccessに公開し、Workerで登録済みの本人を照合する。
function ensureMcpAccessApplication(cmd, app, name, domain, cloudflareId, selectedId, oauthConfiguration) {
  const policy = selectedId === cloudflareId ? {
    name: "MitamaPokke Cloudflare owner", decision: "allow", include: [{ email: { email: state.owner } }],
    require: [{ login_method: { id: cloudflareId } }],
  } : {
    name: "MitamaPokke linked account", decision: "allow",
    include: [{ login_method: { id: selectedId } }],
    require: [],
  };
  const settings = {
    type: "self_hosted", name, domain, destinations: [{ type: "public", uri: domain }],
    allowed_idps: [selectedId], auto_redirect_to_identity: true,
    allow_authenticate_via_warp: false, app_launcher_visible: false, policies: [policy],
  };
  if (!app) {
    if (state.mcpAccessApplicationId) {
      throw new Error(message("登録済みのMCP用Accessアプリを確認できません。", "Could not find the configured Access application for MCP."));
    }
    const created = cfCommand([...cmd, "create", ...body({ ...settings, oauth_configuration: oauthConfiguration })]);
    if (!created?.id) throw new Error(message("MCP用Accessアプリの作成を確認できません。", "Could not verify that the Access application for MCP was created."));
    state.mcpAccessApplicationId = created.id;
    saveState();
    return;
  }
  const details = cfCommand([...cmd, "get", app.id]);
  const [currentPolicy] = details.policies ?? [];
  const normalizeRules = (rules = []) => JSON.stringify(rules.map((rule) => JSON.stringify(rule)).sort());
  const configured = details.policies?.length === 1 && currentPolicy.name === policy.name
    && currentPolicy.decision === policy.decision && !currentPolicy.exclude?.length
    && normalizeRules(currentPolicy.include) === normalizeRules(policy.include)
    && normalizeRules(currentPolicy.require) === normalizeRules(policy.require)
    && details.allowed_idps?.length === 1 && details.allowed_idps[0] === selectedId
    && details.auto_redirect_to_identity === true;
  if (details.oauth_configuration?.enabled !== true || details.allow_authenticate_via_warp === true
      || details.destinations?.some(({ uri }) => uri !== domain)
      || (state.mcpAccessApplicationId ? state.mcpAccessApplicationId !== app.id : !configured)) {
    throw new Error(message("MCP用Accessアプリの設定を確認してください。", "Check the settings of the Access application for MCP."));
  }
  if (!configured) {
    const managedPolicy = details.policies?.find((current) => current.name === policy.name);
    cfCommand([...cmd, "update", app.id, ...body({
      ...details, ...settings, policies: [{ ...managedPolicy, ...policy, exclude: [] }],
    })]);
  }
  state.mcpAccessApplicationId = app.id;
  saveState();
}

// Webのログイン経路を設定し、MCPには所有者登録を読み直して反映する。
function configureAccess(provider, webProviders) {
  ensureAccessApplication(state.name + " attachments", state.host + "/files/*", {
    app_launcher_visible: false,
    policies: [{ name: "Signed files", decision: "bypass", include: [{ everyone: {} }] }],
  });
  const access = ["zero-trust", "access", "applications"];
  const mcpName = state.name + " MCP";
  const mcpDomain = state.host + "/mcp";
  findMcpAccessApplication(access, mcpName, mcpDomain);
  const ownerRoutes = ["/api/*", "/setup", "/auth/cloudflare"];
  const oauthConfiguration = {
    enabled: true,
    dynamic_client_registration: {
      enabled: true,
      allow_any_on_localhost: false,
      allow_any_on_loopback: true,
      allowed_uris: state.redirectUris ?? [],
    },
  };
  const ownerApp = ensureAccessApplication(state.name, state.host + "/api/*", {
    destinations: ownerRoutes.map((path) => ({ type: "public", uri: state.host + path })),
    allowed_idps: [provider.id], auto_redirect_to_identity: true,
    oauth_configuration: oauthConfiguration,
    policies: [{ name: "MitamaPokke owner", decision: "allow", include: [{ email: { email: state.owner } }] }],
  }, [mcpDomain, state.host]);
  const legacy = state.legacyWorkspace;
  const workspace = legacy && webProviders.find(({ key, id }) => key === "google-workspace" && id === legacy.id);
  // 古いGoogleの入口を先に移動してから、個人向けGoogle用の入口を作る。
  const providerOrder = workspace ? [workspace, ...webProviders.filter((entry) => entry !== workspace)] : webProviders;
  for (const provider of providerOrder) {
    const { key, id } = provider;
    const previous = provider === workspace;
    ensureAccessApplication(state.name + " " + key, state.host + "/auth/" + key, {
      allowed_idps: [id], auto_redirect_to_identity: true, allow_authenticate_via_warp: false,
      policies: [{
        name: "MitamaPokke account linking", decision: "allow", include: [{ login_method: { id } }],
      }],
    }, previous ? state.host + "/auth/google" : undefined, previous ? state.name + " google" : undefined);
  }
  if (workspace && typeof legacy.generation === "string") {
    cfCommand(["d1", "query", state.databaseId, ...body({
      sql: "UPDATE instance_owner SET oauth_provider = 'google-workspace' WHERE oauth_provider = 'google' AND auth_generation = ?",
      params: [legacy.generation],
    })]);
  }
  return (method) => {
    const selected = method === null || method === "cloudflare" ? provider : webProviders.find(({ key }) => key === method);
    if (!selected) throw new Error(message(
      "登録済みのMCPログイン方式をCloudflare Accessで確認してください。",
      "Check the registered MCP sign-in method in Cloudflare Access.",
    ));
    const mcpApp = findMcpAccessApplication(access, mcpName, mcpDomain);
    ensureMcpAccessApplication(access, mcpApp, mcpName, mcpDomain, provider.id, selected.id,
      ownerApp?.oauth_configuration ?? oauthConfiguration);
  };
}

// Webのログイン誘導、MCPの認証要求、添付の署名チェックが反映されるまで待つ。
async function checkAccess(providers) {
  const origin = "https://" + state.host;
  const webLoginPaths = ["/auth/cloudflare", ...providers.map(({ key }) => "/auth/" + key)];
  let probeFailures = 0;
  await waitForPropagation(async () => {
    const requests = { redirect: "manual", headers: { "user-agent": "MitamaPokke-Setup/1.0" }, signal: AbortSignal.timeout(10000) };
    const result = await Promise.allSettled([
      fetch(origin, { ...requests, headers: { ...requests.headers, accept: "text/html" } }),
      fetch(origin + "/setup", { ...requests, headers: { ...requests.headers, accept: "text/html" } }),
      fetch(origin + "/mcp", { ...requests, method: "POST", headers: { ...requests.headers, accept: "application/json, text/event-stream" } }),
      fetch(origin + "/api/library", { ...requests, headers: { ...requests.headers, accept: "application/json" } }),
      fetch(origin + "/files/" + "0".repeat(32), requests),
      ...webLoginPaths.map((path) => fetch(origin + path, { ...requests, headers: { ...requests.headers, accept: "text/html" } })),
    ]);
    const [web, setup, mcp, api, file, ...logins] = result.map((request) => request.value);
    const fileError = await file?.json().catch(() => null);
    await Promise.allSettled([web, setup, mcp, api, ...logins].map((response) => response?.body?.cancel()));
    const unreachable = result.some((request) => request.status === "rejected" || request.value.status >= 500);
    probeFailures = unreachable ? probeFailures + 1 : 0;
    if (probeFailures > 3) {
      throw new Error(message(
        "公開URLへの接続またはサーバーの応答で問題が続いています。公開URLの状態を確認してください。",
        "The public URL repeatedly failed to respond or returned a server error. Check the deployed URL.",
      ));
    }
    if (web?.status !== 303 || !["/setup", "/login", ...webLoginPaths].includes(web.headers.get("location"))
        || ![setup, ...logins].every((response) => response?.status === 302 && response.headers.has("location"))
        || file?.status !== 403 || fileError?.error !== "原本リンクが無効か期限切れです。") return false;
    const confirmations = await Promise.all([mcp, api].map((response) =>
      hasOAuthDiscovery(response, origin, { ...requests.headers, accept: "application/json" }, AbortSignal.timeout(10000))));
    return confirmations.every(Boolean);
  }, "Cloudflare Accessの設定", "the Cloudflare Access settings");
}

// 所有者の登録状態と、MCPに適用する方式をD1から読み取る。
function readSetupStatus() {
  const result = cfCommand(["d1", "query", state.databaseId, ...body({
    sql: `SELECT instance_owner.oauth_provider AS provider, instance_setup.reset_digest IS NOT NULL AS reset_pending
      FROM instance_setup LEFT JOIN instance_owner USING (singleton) WHERE singleton = 1`,
  })]);
  const rows = Array.isArray(result) ? result[0]?.results : result?.results;
  if (rows?.length !== 1) throw new Error(message(
    "初期設定の状態を確認できません。",
    "Could not verify the initial setup status.",
  ));
  return rows[0];
}

// ブラウザーで選んだログイン方式を、所有者の登録完了後にMCPへ反映する。
async function showSetup(status, configureMcp) {
  const code = options["reset-setup"] ? randomBytes(32).toString("hex") : null;
  if (code) {
    const result = cfCommand(["d1", "query", state.databaseId, ...body({
      sql: "UPDATE instance_setup SET reset_digest = ? WHERE singleton = 1 RETURNING singleton",
      params: [createHash("sha256").update(code).digest("hex")],
    })]);
    const rows = Array.isArray(result) ? result[0]?.results : result?.results;
    if (rows?.length !== 1) throw new Error(message("初期設定コードを再発行できませんでした。", "Could not reissue the setup code."));
  }
  const needsSetup = Boolean(code) || status.provider === null;
  section("🎉", "MITAMA POKKEを開く", "Open MITAMA POKKE");
  if (needsSetup) {
    if (!code && status.reset_pending) {
      console.log(message(
        "リセット済みです。再発行したコードを使うか、npm run setup:cloudflare-ja -- --reset-setup を再実行してください。",
        "Setup was reset. Use the new code or run npm run setup:cloudflare -- --reset-setup again.",
      ));
    } else {
      showBrowserCodeInstructions();
      console.log(code ?? JSON.parse(readFileSync(secretsFile, "utf8")).INITIAL_SETUP_CODE);
    }
  }
  await offerBrowser("https://" + state.host + "/");
  if (!needsSetup) return;

  let registration;
  try {
    await waitForPropagation(() => {
      registration = readSetupStatus();
      return registration.provider !== null;
    }, "初期設定", "initial setup");
  } catch (error) {
    if (!(error instanceof PropagationPending)) throw error;
    throw new PropagationPending(message(
      "ブラウザーで初期設定を終えてから、npm run setup:cloudflare-ja を実行すると、選んだ認証方式をMCPに反映します。",
      "Finish setup in the browser, then run npm run setup:cloudflare to apply your selected sign-in method to MCP.",
    ));
  }
  configureMcp(registration.provider);
  console.log("✅ " + message("選んだログイン方式をMCPに反映しました。", "Applied the selected sign-in method to MCP."));
}

const lock = join(directory, "running.lock");
const name = "mitamapokke-" + randomBytes(4).toString("hex");
// 引数の検証に失敗したときも、起動コマンドの言語で案内する。
const language = process.argv.slice(2).includes("--japanese") ? "ja" : "en";
let options;
let state;
let runningChild;
let stopping;
let locked = false;
try {
  process.on("SIGINT", () => stop(130));
  process.on("SIGTERM", () => stop(143));
  ({ values: options } = parseArgs({ options: {
    japanese: { type: "boolean" },
    "redirect-uri": { type: "string", multiple: true },
    "reauthenticate": { type: "boolean" },
    "reset-setup": { type: "boolean" },
    "iphone-share": { type: "boolean" },
    "shortcut-language": { type: "string" },
  } }));
  const shortcutLocale = options["shortcut-language"] ?? "en";
  if (!Object.hasOwn(languages, shortcutLocale) || (options["shortcut-language"] && !options["iphone-share"])) {
    throw new Error(message(
      "--shortcut-language には --iphone-share と、en、ja、zh-Hans、hi、es のいずれかを指定してください。",
      "Use --shortcut-language with --iphone-share and one of en, ja, zh-Hans, hi, or es.",
    ));
  }
  if (options["iphone-share"]) checkIphoneSigning(language);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  locked = true;
  process.once("exit", () => unlinkSync(lock));
  state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : { name, profile: name };
  if (options["reset-setup"] && !state.host) throw new Error(message(
    "先に npm run setup:cloudflare-ja を完了してください。",
    "Complete npm run setup:cloudflare first.",
  ));
  if (options["redirect-uri"]) {
    const redirects = options["redirect-uri"].map((value) => {
      const url = URL.canParse(value) ? new URL(value) : null;
      if (url?.protocol !== "https:" || url.username || url.password || url.hash || value.includes("*")) {
        throw new Error(message(
          "OAuthのリダイレクトURIは、ワイルドカードを含まないHTTPSのURLを指定してください。",
          "Use an HTTPS URL without wildcards for the OAuth redirect URI.",
        ));
      }
      return url.href;
    });
    if (state.host && redirects.some((uri) => !state.redirectUris?.includes(uri))) {
      throw new Error(message(
        "公開済みの環境では、リダイレクトURIをCloudflare AccessのManaged OAuth設定で追加してください。",
        "For an existing deployment, add redirect URIs under Managed OAuth in Cloudflare Access.",
      ));
    }
    state.redirectUris = redirects;
  }
  saveState();
  childEnv.CLOUDFLARE_ACCOUNT_ID = await selectAccount();
  if (state.host) verifyWorkerOrigin(state, cfCommand, language);
  await checkRequirements();
  const identityProviders = items(cfCommand(["zero-trust", "identity-providers", "list"]), "identityProviders");
  const cloudflareProvider = cloudflareIdentityProvider(identityProviders);
  rememberLegacyWorkspace(identityProviders);
  const webProviders = configuredWebProviders(identityProviders);
  const currentProviderBindings = webProviders.map(({ key, id }) => [key, id]);
  const bundle = await buildWorker();
  if (!state.host) {
    await provisionData();
    await deployWorker(webProviders, cloudflareProvider.id, bundle);
  } else {
    const version = activeWorkerVersion();
    updateExistingDatabase();
    const workerChanged = !version || state.workerVersion !== version || state.workerBuildDigest !== bundle.digest;
    const settingsChanged = !state.backgroundImportsDeployed || !state.libraryRevisionDeployed || !state.notePinsDeployed
      || !state.ownerLoginDeployed || !state.ownerOAuthLinkingDeployed || state.mcpOAuthCloudflareId !== cloudflareProvider.id
      || (options["iphone-share"] && !state.iphoneSharingDeployed)
      || JSON.stringify(state.webOAuthProviderBindings) !== JSON.stringify(currentProviderBindings);
    if (workerChanged || settingsChanged) await deployWorker(webProviders, cloudflareProvider.id, bundle, version);
    else console.log(message("Workerは現在のビルドと同じバージョンです。", "The active Worker matches the current build."));
  }
  section("🔒", "Cloudflare Accessの設定", "Configure Cloudflare Access");
  console.log(message("所有者だけがログインできるようにし、認証の設定を確認します。", "Restricting sign-in to the owner and verifying the authentication settings."));
  const configureMcp = configureAccess(cloudflareProvider, webProviders);
  const setupStatus = readSetupStatus();
  configureMcp(setupStatus.provider);
  await checkAccess(webProviders);
  if (state.legacyWorkspace) {
    delete state.legacyWorkspace;
    saveState();
  }
  await showSetup(setupStatus, configureMcp);
  if (options["iphone-share"]) {
    const { IPHONE_SHARE_INGEST_TOKEN: ingestToken } = JSON.parse(readFileSync(secretsFile, "utf8"));
    const shortcut = setupIphoneSharing({ directory, state, ingestToken, cfCommand, items, body, locale: shortcutLocale, language });
    section("📲", "iPhone共有の準備完了", "iPhone sharing is ready");
    console.log(shortcut);
    console.log(message("このファイルを自分のiPhoneにAirDropして開きます。", "AirDrop this file to your iPhone and open it."));
  }
} catch (error) {
  if (error instanceof PropagationPending) {
    section("⏳", "Cloudflareの反映待ち", "Waiting for Cloudflare");
    console.log(error.message);
  } else if (!locked && error.code === "EEXIST") {
    section("🛑", "セットアップの停止", "Setup stopped", process.stderr);
    console.error(message(
      `別のセットアップが実行中です。停止済みの場合は ${lock} を削除してやり直してください。`,
      `Another setup is running. If it has already stopped, remove ${lock} and try again.`,
    ));
  } else {
    section("🛑", "セットアップの停止", "Setup stopped", process.stderr);
    console.error(error.message);
    console.error(message(
      "確認後に npm run setup:cloudflare-ja を再実行してください。",
      "Resolve the issue, then run npm run setup:cloudflare again.",
    ));
  }
  process.exitCode = 1;
}
