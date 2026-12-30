import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// iPhone専用の登録経路と保存ファイル名。
const sharePath = "/api/share/iphone";
const shortcutName = "ミタマポッケに送る";

// Cloudflareの設定を始める前に署名に必要なMacのツールを確認する。
export function checkIphoneSigning() {
  if (process.platform !== "darwin" || !existsSync("/usr/bin/shortcuts") || !existsSync("/usr/bin/plutil")) {
    throw new Error("iPhone共有の設定は、ショートカットアプリが使えるMacで実行してください。");
  }
}

// 初回にだけ登録専用のサービストークンを発行し、再実行では保存済みの値を使う。
function loadCredentials(file, name, ingestToken, cfCommand, items, body) {
  const temporary = file + ".tmp";
  if (!existsSync(file) && existsSync(temporary)) renameSync(temporary, file);
  if (existsSync(file)) {
    const stored = JSON.parse(readFileSync(file, "utf8"));
    if (!stored.token_id || !stored.client_id || !stored.client_secret || stored.ingest_token !== ingestToken) {
      throw new Error("保存済みのiPhone共有認証情報とWorkerの設定が一致しません。");
    }
    const token = cfCommand(["zero-trust", "access", "service-tokens", "get", stored.token_id]);
    if (token.name !== name || token.client_id !== stored.client_id || token.enabled === false
        || (token.expires_at && Date.parse(token.expires_at) <= Date.now())) {
      throw new Error("Cloudflare AccessでiPhone共有用トークンの状態と期限を確認してください。");
    }
    return stored;
  }

  const tokens = items(cfCommand(["zero-trust", "access", "service-tokens", "list", "--name", name]), "service_tokens");
  if (tokens.some((token) => token.name === name)) {
    throw new Error("iPhone共有用トークンは発行済みです。保存していた credentials.json を復元してください。");
  }
  const token = cfCommand(["zero-trust", "access", "service-tokens", "create", ...body({ name, duration: "8760h" })]);
  if (!token.id || !token.client_id || !token.client_secret) throw new Error("iPhone共有用トークンを取得できませんでした。");
  const value = { token_id: token.id, client_id: token.client_id, client_secret: token.client_secret, ingest_token: ingestToken };
  writeFileSync(temporary, JSON.stringify(value) + "\n", { flag: "wx", mode: 0o600 });
  renameSync(temporary, file);
  return value;
}

// 登録専用の完全一致パスだけにサービス認証を割り当てる。
function configureAccess(domain, name, tokenId, cfCommand, items, body) {
  const prefix = ["zero-trust", "access", "applications"];
  const apps = items(cfCommand([...prefix, "list", "--domain", domain, "--exact"]), "applications")
    .filter((app) => app.domain === domain || app.destinations?.some(({ uri }) => uri === domain));
  if (apps.length) {
    const existing = apps.length === 1 && cfCommand([...prefix, "get", apps[0].id]);
    const [policy] = existing?.policies ?? [];
    const singlePath = !existing?.destinations?.length
      || (existing.destinations.length === 1 && existing.destinations[0].uri === domain);
    if (existing?.name === name && singlePath && existing.policies?.length === 1 && policy.decision === "non_identity"
        && policy.include?.length === 1 && policy.include[0].service_token?.token_id === tokenId
        && !policy.require?.length && !policy.exclude?.length) return;
    throw new Error("iPhone共有専用パスに既存のAccess設定があります。Cloudflareで対象の設定を確認してください。");
  }

  const created = cfCommand([...prefix, "create", ...body({
    type: "self_hosted", name, domain, app_launcher_visible: false,
    policies: [{ name: "iPhone sharing only", decision: "non_identity", include: [{ service_token: { token_id: tokenId } }] }],
  })]);
  if (!created?.id || created.domain !== domain) throw new Error("iPhone共有専用パスのAccess設定を確認できませんでした。");
}

// ショートカットの各アクションには参照用のUUIDを付ける。
function action(name, parameters = {}) {
  return { WFWorkflowActionIdentifier: `is.workflow.actions.${name}`, WFWorkflowActionParameters: { UUID: uuid(), ...parameters } };
}

// Appleのアクションが使用する形式で識別子を返す。
function uuid() {
  return randomUUID().toUpperCase();
}

// アクションの出力への参照を作る。
function output(step, name) {
  return { Type: "ActionOutput", OutputUUID: step.WFWorkflowActionParameters.UUID, OutputName: name };
}

// 入力をファイルなどの元の型のまま渡す。
function attachment(value) {
  return { WFSerializationType: "WFTextTokenAttachment", Value: value };
}

// ショートカットのテキスト欄に定数や変数を置く。
function text(string = "", reference) {
  const value = { string };
  if (reference) {
    value.attachmentsByRange = { [`{${string.length}, 1}`]: reference };
    value.string += "\ufffc";
  }
  return { WFSerializationType: "WFTextTokenString", Value: value };
}

// HTTPヘッダーとJSON本文はショートカットの辞書形式で組み立てる。
function dictionary(fields) {
  const entries = Object.entries(fields).map(([key, value]) => ({ WFItemType: 0, WFKey: text(key), WFValue: value }));
  return { WFSerializationType: "WFDictionaryFieldValue", Value: { WFDictionaryFieldValueItems: entries } };
}

// 選択肢、条件、繰り返しの開始と終わりを同じ識別子で対応づける。
function block(name, id, mode, parameters = {}) {
  return action(name, { GroupingIdentifier: id, WFControlFlowMode: mode, ...parameters });
}

// サーバーからIDが返らないときは応答を出して処理を止める。
function showFailureIfNeeded(request) {
  const response = output(request, "Contents of URL");
  const parsed = action("detect.dictionary", { WFInput: attachment(response) });
  const saved = action("getvalueforkey", {
    WFInput: attachment(output(parsed, "Dictionary")), WFDictionaryKey: "id", WFGetDictionaryValueType: "Value",
  });
  const condition = uuid();
  return [parsed, saved, block("conditional", condition, 0, {
    WFCondition: 101,
    WFInput: { Type: "Variable", Variable: attachment(output(saved, "Dictionary Value")) },
  }), action("showresult", { Text: text("保存できませんでした。公開版からの応答\n", response) }),
  action("exit"), block("conditional", condition, 2)];
}

// URL・文章のJSON送信と、各添付のバイナリ送信を同じ共有メニューにまとめる。
function makeWorkflow(endpoint, credentials) {
  const input = { Type: "ExtensionInput" };
  const headers = {
    "CF-Access-Client-Id": text(credentials.client_id),
    "CF-Access-Client-Secret": text(credentials.client_secret),
    Authorization: text("Bearer " + credentials.ingest_token),
  };
  const request = { WFURL: endpoint, WFHTTPMethod: "POST" };
  const menu = uuid();
  const loop = uuid();
  const textInput = action("gettext", { WFTextActionText: text("", input) });
  const sendText = action("downloadurl", {
    ...request, WFHTTPBodyType: "JSON", WFHTTPHeaders: dictionary(headers),
    WFJSONValues: dictionary({ text: text("", output(textInput, "Text")) }),
  });
  const item = action("getvariable", { WFVariable: attachment({ Type: "Variable", VariableName: "Repeat Item" }) });
  const file = attachment(output(item, "Variable"));
  const name = action("getitemname", { WFInput: file });
  const encodedName = action("urlencode", { WFInput: attachment(output(name, "Name")), WFEncodeMode: "Encode" });
  const sendFile = action("downloadurl", {
    ...request, WFHTTPBodyType: "File", WFRequestVariable: file, WFFormValues: dictionary({}),
    WFHTTPHeaders: dictionary({ ...headers, "X-File-Name": text("", output(encodedName, "URL Encoded Text")) }),
  });
  const done = "ミタマポッケに保存しました。";

  return {
    WFWorkflowName: shortcutName,
    WFWorkflowTypes: ["ActionExtension"],
    WFWorkflowHasShortcutInputVariables: true,
    WFWorkflowHasOutputFallback: false,
    WFWorkflowClientVersion: "4033.0.4.3",
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: "900",
    WFWorkflowIcon: { WFWorkflowIconStartColor: 436800255, WFWorkflowIconGlyphNumber: 59843 },
    WFWorkflowInputContentItemClasses: [
      "WFURLContentItem", "WFStringContentItem", "WFRichTextContentItem", "WFImageContentItem", "WFPDFContentItem", "WFGenericFileContentItem",
    ],
    WFWorkflowOutputContentItemClasses: [],
    WFWorkflowImportQuestions: [],
    WFWorkflowActions: [
      block("choosefrommenu", menu, 0, { WFMenuPrompt: "ミタマポッケに送る内容", WFMenuItems: ["URL・文章", "写真・ファイル"] }),
      block("choosefrommenu", menu, 1, { WFMenuItemTitle: "URL・文章" }),
      textInput, sendText, ...showFailureIfNeeded(sendText), action("showresult", { Text: done }),
      block("choosefrommenu", menu, 1, { WFMenuItemTitle: "写真・ファイル" }),
      block("repeat.each", loop, 0, { WFInput: attachment(input) }),
      item, name, encodedName, sendFile, ...showFailureIfNeeded(sendFile),
      block("repeat.each", loop, 2), action("showresult", { Text: done }),
      block("choosefrommenu", menu, 2),
    ],
  };
}

// 外部ライブラリを使わず、ショートカットの値をプロパティリストに変換する。
function plistValue(value) {
  if (typeof value === "string") {
    return `<string>${value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</string>`;
  }
  if (typeof value === "number") return `<integer>${value}</integer>`;
  if (typeof value === "boolean") return value ? "<true/>" : "<false/>";
  if (Array.isArray(value)) return `<array>${value.map(plistValue).join("")}</array>`;
  const pairs = Object.entries(value).map(([key, entry]) => `<key>${key}</key>${plistValue(entry)}`);
  return `<dict>${pairs.join("")}</dict>`;
}

// 署名に成功するまで、以前に作成したショートカットは置き換えない。
function signShortcut(directory, workflow) {
  const temporary = mkdtempSync(join(directory, ".sign-"));
  const input = join(temporary, "unsigned.shortcut");
  const outputPath = join(temporary, "signed.shortcut");
  const target = join(directory, shortcutName + ".shortcut");
  try {
    writeFileSync(input, `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">${plistValue(workflow)}</plist>\n`, { mode: 0o600 });
    const sign = () => spawnSync("/usr/bin/shortcuts", ["sign", "--mode", "anyone", "--input", input, "--output", outputPath], { timeout: 60_000 });
    let result = sign();
    if (result.status !== 0) {
      rmSync(outputPath, { force: true });
      const converted = spawnSync("/usr/bin/plutil", ["-convert", "binary1", input]);
      if (converted.status === 0) result = sign();
    }
    if (result.status !== 0) throw new Error("Appleの署名に失敗しました。MacでiCloudにログインしていることを確認し、再実行してください。");
    const signed = readFileSync(outputPath);
    if (signed.subarray(0, 4).toString() !== "AEA1") throw new Error("署名済みファイルを確認できませんでした。");
    const staged = join(temporary, shortcutName + ".shortcut");
    writeFileSync(staged, signed, { mode: 0o600 });
    renameSync(staged, target);
    return target;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

// デプロイ済みの自分の環境に紐づく、設定入力済みのショートカットを作る。
export function setupIphoneSharing({ directory, state, ingestToken, cfCommand, items, body }) {
  const hostPattern = /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/;
  if (!hostPattern.test(state.host ?? "") || !state.host.startsWith(state.name + ".") || !/^[a-f0-9]{64}$/.test(ingestToken ?? "")) {
    throw new Error("自分のWorkerの公開URLとiPhone共有用の登録トークンを確認できません。");
  }
  const folder = join(directory, "iphone-sharing");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const name = state.name + " iPhone sharing";
  const credentials = loadCredentials(join(folder, "credentials.json"), name, ingestToken, cfCommand, items, body);
  configureAccess(state.host + sharePath, name, credentials.token_id, cfCommand, items, body);
  return signShortcut(folder, makeWorkflow("https://" + state.host + sharePath, credentials));
}
