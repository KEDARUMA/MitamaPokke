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
function text(string = "", ...parts) {
  const value = { string };
  for (const part of parts) {
    if (typeof part === "string") {
      value.string += part;
      continue;
    }
    value.attachmentsByRange ??= {};
    value.attachmentsByRange[`{${value.string.length}, 1}`] = part;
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

// サーバーから必要な値が返らないときは応答を出して処理を止める。
function checkShareResponse(request, key = "id") {
  const response = output(request, "Contents of URL");
  const parsed = action("detect.dictionary", { WFInput: attachment(response) });
  const saved = action("getvalueforkey", {
    WFInput: attachment(output(parsed, "Dictionary")), WFDictionaryKey: key, WFGetDictionaryValueType: "Value",
  });
  const condition = uuid();
  const value = output(saved, "Dictionary Value");
  return { value, steps: [
    parsed, saved, block("conditional", condition, 0, { WFCondition: 101, WFInput: { Type: "Variable", Variable: attachment(value) } }),
    action("showresult", { Text: text("保存できませんでした。公開版からの応答\n", response) }),
    action("exit"), block("conditional", condition, 2),
  ] };
}

// iPhoneとMacの共有を同じメモ入力画面へ渡す。
function makeWorkflow(endpoint, credentials) {
  const input = { Type: "ExtensionInput" };
  const headers = {
    "CF-Access-Client-Id": text(credentials.client_id),
    "CF-Access-Client-Secret": text(credentials.client_secret),
    Authorization: text("Bearer " + credentials.ingest_token),
  };
  const request = { WFURL: endpoint, WFHTTPMethod: "POST" };
  const textTypeCheck = uuid();
  const fileUrlCheck = uuid();
  const loop = uuid();
  const fileLimit = uuid();
  const uploadLimit = uuid();
  const jsonRequest = (mode, fields) => action("downloadurl", {
    ...request, WFHTTPBodyType: "JSON", WFHTTPHeaders: dictionary({ ...headers, "X-Share-Note": text(mode) }),
    WFJSONValues: dictionary(fields),
  });

  // サーバーが発行した入力画面のURLを標準ブラウザーで開く。
  const openComposer = (request) => {
    const page = checkShareResponse(request, "url");
    return [request, ...page.steps, action("openurl", { WFInput: attachment(page.value) })];
  };
  const textInput = action("gettext", { WFTextActionText: text("", input) });
  const sendUrl = jsonRequest("compose-url", { url: text("", output(textInput, "Text")) });
  // 種類名は端末の言語に合わせ、同じ端末で作ったサンプルから取得する。
  const first = action("getitemfromlist", { WFInput: attachment(input), WFItemSpecifier: "First Item" });
  const itemType = (step, name) => action("getitemtype", { WFInput: attachment(output(step, name)) });
  const sharedType = itemType(first, "Item from List");
  const textSample = action("gettext", { WFTextActionText: text("Aa") });
  const richSample = action("getrichtextfrommarkdown", { WFInput: attachment(output(textSample, "Text")) });
  const urlSample = action("url", { WFURLActionURL: "https://example.invalid/" });
  const plainType = itemType(textSample, "Text");
  const richType = itemType(richSample, "Rich Text from Markdown");
  const urlType = itemType(urlSample, "URL");
  const textKind = action("text.match", {
    text: text("", output(sharedType, "Type")),
    WFMatchTextPattern: text("^(?:", output(plainType, "Type"), "|", output(richType, "Type"), "|", output(urlType, "Type"), ")$"),
  });
  // ファイルURLが渡されたときは、通常のWeb URLの経路に流さない。
  const fileUrl = action("text.match", {
    text: text("", output(sharedType, "Type"), "\n", output(textInput, "Text")),
    WFMatchTextPattern: text("^", output(urlType, "Type"), "\\nfile:"),
  });

  const count = action("count", { Input: attachment(input), WFCountType: "Items" });
  const fileCount = output(count, "Count");
  const prepare = jsonRequest("prepare", {});
  const batch = checkShareResponse(prepare);
  const item = action("getvariable", { WFVariable: attachment({ Type: "Variable", VariableName: "Repeat Item" }) });
  const file = attachment(output(item, "Variable"));
  const size = action("properties.files", { WFInput: file, WFContentItemPropertyName: "File Size" });
  const sizeBytes = action("detect.number", { WFInput: attachment(output(size, "File Size")) });
  const name = action("getitemname", { WFInput: file });
  const encodedName = action("urlencode", { WFInput: attachment(output(name, "Name")), WFEncodeMode: "Encode" });
  const sendFile = action("downloadurl", {
    ...request, WFHTTPBodyType: "File", WFRequestVariable: file, WFFormValues: dictionary({}),
    WFHTTPHeaders: dictionary({
      ...headers, "X-Share-Note": text("attachment"), "X-Share-Batch": text("", batch.value),
      "X-Share-Part": text("", { Type: "Variable", VariableName: "Repeat Index" }),
      "X-File-Name": text("", output(encodedName, "URL Encoded Text")),
    }),
  });
  const composeFiles = jsonRequest("compose-files", { batch: text("", batch.value), count: text("", fileCount) });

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
      "WFURLContentItem", "WFStringContentItem", "WFRichTextContentItem", "WFImageContentItem",
      "WFAVAssetContentItem", "WFPDFContentItem", "WFGenericFileContentItem",
    ],
    WFWorkflowOutputContentItemClasses: [],
    WFWorkflowImportQuestions: [],
    WFWorkflowActions: [
      first, sharedType, textSample, richSample, urlSample, plainType, richType, urlType, textKind,
      block("conditional", textTypeCheck, 0, {
        WFCondition: 100, WFInput: { Type: "Variable", Variable: attachment(output(textKind, "Matches")) },
      }),
      textInput, fileUrl,
      block("conditional", fileUrlCheck, 0, {
        WFCondition: 101, WFInput: { Type: "Variable", Variable: attachment(output(fileUrl, "Matches")) },
      }),
      ...openComposer(sendUrl), action("exit"),
      block("conditional", fileUrlCheck, 2), block("conditional", textTypeCheck, 2),
      count,
      block("conditional", fileLimit, 0, {
        WFCondition: 2, WFInput: { Type: "Variable", Variable: attachment(fileCount) }, WFNumberValue: 12,
      }),
      action("showresult", { Text: "添付は一度に12件までです。" }), action("exit"), block("conditional", fileLimit, 2),
      prepare, ...batch.steps,
      block("repeat.each", loop, 0, { WFInput: attachment(input) }),
      item, size, sizeBytes,
      block("conditional", uploadLimit, 0, {
        WFCondition: 2,
        WFInput: { Type: "Variable", Variable: attachment(output(sizeBytes, "Numbers")) },
        WFNumberValue: 100_000_000,
      }),
      action("showresult", { Text: "共有メニューから送れるファイルは1件100 MBまでです。ブラウザー版でメモに添付してください。" }),
      action("exit"), block("conditional", uploadLimit, 2),
      name, encodedName, sendFile, ...checkShareResponse(sendFile).steps,
      block("repeat.each", loop, 2), ...openComposer(composeFiles),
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
    const header = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">';
    writeFileSync(input, `${header}\n<plist version="1.0">${plistValue(workflow)}</plist>\n`, { mode: 0o600 });
    const sign = () => spawnSync("/usr/bin/shortcuts", ["sign", "--mode", "anyone", "--input", input, "--output", outputPath], { encoding: "utf8", timeout: 60_000 });
    let result = sign();
    if (result.status !== 0) {
      rmSync(outputPath, { force: true });
      const converted = spawnSync("/usr/bin/plutil", ["-convert", "binary1", input]);
      if (converted.status === 0) result = sign();
    }
    if (result.status !== 0) {
      const code = /NSURLErrorDomain error \d+/.exec(result.stderr ?? "")?.[0] ?? result.error?.code;
      throw new Error(`Appleの署名に失敗しました${code ? `（${code}）` : ""}。MacのiCloudとネットワークの状態を確認してください。`);
    }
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

// 選択済みアカウントのWorkerを照会し、保存済みの送信先と照合する。
export function verifyIphoneShareOrigin(state, cfCommand) {
  const hostPattern = /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/;
  if (typeof state.host === "string" && hostPattern.test(state.host)
      && state.host.split(".")[0] === state.name) {
    const worker = cfCommand(["workers", "get", state.name]);
    const url = worker?.subdomain?.url;
    const live = typeof url === "string" ? URL.parse(url) : null;
    if (live?.href === `https://${state.host}/`) return live.origin;
  }
  throw new Error("現在のCloudflareアカウントで確認したWorkerの公開URLと、保存済みの接続先が一致しません。自分の環境の設定を確認してください。");
}

// デプロイ済みの自分の環境に紐づく、設定入力済みのショートカットを作る。
export function setupIphoneSharing({ directory, state, ingestToken, cfCommand, items, body }) {
  if (!/^[a-f0-9]{64}$/.test(ingestToken ?? "")) {
    throw new Error("iPhone共有用の登録トークンを確認できません。");
  }
  const origin = verifyIphoneShareOrigin(state, cfCommand);
  const folder = join(directory, "iphone-sharing");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const name = state.name + " iPhone sharing";
  const credentials = loadCredentials(join(folder, "credentials.json"), name, ingestToken, cfCommand, items, body);
  const endpoint = new URL(sharePath, origin);
  configureAccess(endpoint.host + endpoint.pathname, name, credentials.token_id, cfCommand, items, body);
  return signShortcut(folder, makeWorkflow(endpoint.href, credentials));
}
