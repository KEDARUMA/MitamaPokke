import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import fileIcons from "../../assets/file-icons/extensions.json";
import fileIconSprite from "../../assets/file-icons/file-icons.svg";
import widgetStyles from "./mcp-search-widget.css";
import libraryStyles from "./library-cards.css";
import { LibraryCardBody, matchLocation } from "./library-card.jsx";
import { observeLibraryBoard } from "./library-board.js";
import { renderPdfThumbnail } from "./pdf-thumbnail.js";
import { renderVideoThumbnail } from "./video-thumbnail.js";
import { languages, supportedLocale } from "../locale.js";
import { t } from "./messages.js";

// リンク先とメディアの取得先を、ウィジェットを配信したオリジンに限定する。
const origin = new URL(import.meta.url).origin;
const widgetElement = document.getElementById("widget");
const resultsElement = document.getElementById("results");
const buildVersionElement = document.getElementById("build-version");
const searchInfoElement = document.getElementById("search-info") ?? document.createElement("p");
searchInfoElement.id = "search-info";
resultsElement.before(searchInfoElement);
const svgNamespace = "http://www.w3.org/2000/svg";
// 古いウィジェットのHTMLから読み込まれた場合も、描画コードと同じ版のスタイルを適用する。
const style = document.createElement("style");
style.textContent = libraryStyles + "\n" + widgetStyles;
document.head.append(style);
const sprite = document.createElement("span");
sprite.className = "file-icons";
sprite.setAttribute("aria-hidden", "true");
sprite.innerHTML = fileIconSprite;
document.body.append(sprite);
let thumbnails;
let boardLayout;
const cardRoots = [];
let hostSupportsLinks = false;
let initialized = false;
let requestId = 0;
let lastResult;

// 初回は英語で表示し、ホストがストレージを許す環境では選択を復元する。
const widgetLocaleKey = "mitamapokke-widget-locale";
const languageSelect = document.getElementById("widget-language") ?? document.createElement("select");
let initialLocale = "en";
try { initialLocale = supportedLocale(localStorage.getItem(widgetLocaleKey)) ?? "en"; } catch {}
languageSelect.id = "widget-language";
if (!languageSelect.isConnected) widgetElement.prepend(languageSelect);
for (const [locale, label] of Object.entries(languages)) {
  const option = new Option(label, locale);
  option.lang = locale;
  languageSelect.add(option);
}
languageSelect.value = initialLocale;
languageSelect.hidden = false;
languageSelect.addEventListener("change", () => {
  const locale = supportedLocale(languageSelect.value) ?? "en";
  try { localStorage.setItem(widgetLocaleKey, locale); } catch {}
  updateLanguage(locale);
  if (lastResult) flushSync(() => render(lastResult));
  reportSize();
});
updateLanguage(initialLocale);

// 結果の共通カードと、見出しとして読み上げる名前を揃える。
function updateLanguage(locale) {
  document.documentElement.lang = locale;
  document.title = t("MITAMA POKKEの検索結果");
  resultsElement.setAttribute("aria-label", t("検索結果"));
  languageSelect.setAttribute("aria-label", t("表示言語"));
}

// MCP Appsのホストにリクエストと通知を送る。
function send(method, params, id) {
  window.parent.postMessage({ jsonrpc: "2.0", method, params, ...(id === undefined ? {} : { id }) }, "*");
}

// MCPの結果をHTMLとして解釈せず、リンクの用途ごとにパスを照合する。
function sameOriginUrl(value, path) {
  if (typeof value !== "string") return;
  const url = URL.parse(value);
  return url?.origin === origin && path.test(url.pathname) ? url.href : undefined;
}

// 表紙と添付の取得先を、署名付きファイルのパスに限定する。
function originalPreviewUrl(value) {
  return sameOriginUrl(value, /^\/files\/(?:[a-f0-9]{32}|[a-f0-9]{64})$/);
}

// ウィジェットからホストの外部リンク操作へ渡す。
function openResultLink(event, href) {
  if (!href) return;
  if (window.openai?.openExternal) {
    event.preventDefault();
    window.openai.openExternal({ href, redirectUrl: false });
  } else if (hostSupportsLinks) {
    event.preventDefault();
    send("ui/open-link", { url: href }, ++requestId);
  }
}

// タイトルとサムネイルから、既存のWeb画面をブラウザーで開く。
function resultLink(value) {
  const link = document.createElement("a");
  const href = sameOriginUrl(value, /^\/$/);
  if (!href) return document.createElement("span");
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.addEventListener("click", (event) => openResultLink(event, href));
  return link;
}

// Webの添付画面と同じ拡張子別アイコンを、サムネイルの代わりに表示する。
function fileIcon(name, kind) {
  const suffixes = name.toLowerCase().replace(/^\./, "").split(".").slice(1);
  const extension = suffixes.map((_, index) => suffixes.slice(index).join("."))
    .find((suffix) => Object.hasOwn(fileIcons, suffix));
  const fallback = { audio: "audio", video: "video", image: "file-earmark-image", pdf: "file-earmark-pdf" };
  const icon = document.createElementNS(svgNamespace, "svg");
  const use = document.createElementNS(svgNamespace, "use");
  icon.setAttribute("viewBox", "0 0 16 16");
  icon.setAttribute("aria-hidden", "true");
  use.setAttribute("href", "#icon-file-type-" + (fileIcons[extension] ?? fallback[kind] ?? "file-earmark"));
  icon.append(use);
  return icon;
}

// 表紙と添付のプレビューを共用し、描画できるまでは形式別アイコンを表示する。
function filePreview(file, signal) {
  const name = file.fileName || t("添付ファイル");
  const preview = document.createElement("span");
  preview.className = "preview";
  preview.append(fileIcon(name, file.kind));
  const url = originalPreviewUrl(file.preview);
  if (!url) return preview;
  if (file.kind === "image") {
    const image = new Image();
    image.alt = "";
    image.loading = "lazy";
    image.decoding = "async";
    image.addEventListener("load", () => preview.firstElementChild?.remove(), { once: true, signal });
    image.addEventListener("error", () => image.remove(), { once: true, signal });
    image.src = url;
    preview.append(image);
  } else {
    const canvas = document.createElement("canvas");
    const display = () => {
      if (!signal.aborted) preview.replaceChildren(canvas);
    };
    if (file.kind === "video") {
      void renderVideoThumbnail(preview, canvas, () => url, signal).then(display, () => {});
    } else if (file.kind === "pdf") {
      const observer = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        void renderPdfThumbnail(canvas, async () => {
          const response = await fetch(url, { signal, credentials: "omit" });
          if (!response.ok) throw new Error(t("PDFを取得できませんでした。"));
          return response.arrayBuffer();
        }, 176, signal, new URL("/files/mcp-preview/pdf?asset=", origin).href).then(display, () => {});
      });
      signal.addEventListener("abort", () => observer.disconnect(), { once: true });
      observer.observe(preview);
    }
  }
  return preview;
}

// 添付のリンクはカード本体と分け、対応するファイル画面を開く。
function attachmentCard(file, signal) {
  const name = file.fileName || t("添付ファイル");
  const link = resultLink(file.href);
  link.className = "attachment";
  link.title = name;
  const label = document.createElement("span");
  label.className = "file-name";
  label.textContent = name;
  link.append(filePreview(file, signal), label);
  return link;
}

// 描画の差し替え時に、前のカードが保持していた取得処理と寸法監視を終了する。
function releaseCards() {
  thumbnails?.abort();
  boardLayout?.release();
  for (const root of cardRoots.splice(0)) root.unmount();
}

// 条件と件数を添え、Webと同じカード本文と列の配置を使う。
function render({ searchResults: matches, searches, semanticUnavailable, buildVersion } = {}) {
  if (!Array.isArray(matches)) return;
  releaseCards();
  thumbnails = new AbortController();
  const modes = { text: t("部分一致"), semantic: t("意味検索"), hybrid: t("部分一致と意味検索") };
  const listFormat = new Intl.ListFormat(document.documentElement.lang);
  const numberFormat = new Intl.NumberFormat(document.documentElement.lang);
  const conditions = searches && listFormat.format(searches.map(({ query, mode }) => t("「{query}」 {mode}", { query, mode: modes[mode] ?? "" })));
  searchInfoElement.textContent = conditions
    ? [conditions, t("{count}件", { count: numberFormat.format(matches.length) }),
      ...(semanticUnavailable ? [t("意味検索を利用できなかった検索は部分一致のみです。")] : [])].join(" · ")
    : "";
  searchInfoElement.hidden = !conditions;
  buildVersionElement.textContent = buildVersion ? t("バージョン {version}", { version: buildVersion }) : "";
  buildVersionElement.hidden = !buildVersion;
  if (!matches.length) {
    resultsElement.textContent = t("一致する資料はありません。");
    return;
  }
  const list = document.createElement("ol");
  list.className = "result-list library-items";
  list.dataset.layout = "cards";
  list.setAttribute("role", "list");
  for (const [index, match] of matches.entries()) {
    const item = document.createElement("li");
    item.className = "library-card";
    const body = document.createElement("div");
    item.append(body);
    const root = createRoot(body);
    const href = sameOriginUrl(match.href, /^\/$/);
    const thumbnail = originalPreviewUrl(match.thumbnail);
    cardRoots.push(root);
    root.render(createElement(LibraryCardBody, {
      item: { ...match, thumbnail, thumbnailKind: thumbnail ? match.thumbnailKind : undefined },
      number: index + 1,
      formatLocation: matchLocation,
      imageUrl: originalPreviewUrl,
      videoUrl: ({ downloadUrl }) => originalPreviewUrl(downloadUrl),
      videoIcon: "#icon-file-type-video",
      renderOpen: (children) => createElement(href ? "a" : "span", {
        className: "card-content", href, title: match.name,
        ...(href ? { target: "_blank", rel: "noopener noreferrer", onClick: (event) => openResultLink(event, href) } : {}),
      }, children),
    }));
    if (match.labels?.length) {
      const labels = document.createElement("div");
      labels.className = "card-labels";
      for (const label of match.labels) {
        const labelText = document.createElement("span");
        labelText.className = "card-label";
        labelText.textContent = "#" + label;
        if (labels.lastChild) labels.append(" ");
        labels.append(labelText);
      }
      item.append(labels);
    }
    if (match.parentNotes?.length) {
      const parents = document.createElement("p");
      parents.className = "parents";
      parents.append(t("参照元メモ") + " ");
      for (const [index, note] of match.parentNotes.entries()) {
        if (index) parents.append(document.documentElement.lang === "ja" || document.documentElement.lang === "zh-Hans" ? "、" : ", ");
        const source = resultLink(note.href);
        source.textContent = note.title;
        parents.append(source);
      }
      item.append(parents);
    }
    if (match.attachments?.length) {
      const attachments = document.createElement("div");
      attachments.className = "attachments";
      attachments.setAttribute("role", "group");
      attachments.setAttribute("aria-label", t("添付ファイル"));
      attachments.tabIndex = 0;
      attachments.append(...match.attachments.map((file) => attachmentCard(file, thumbnails.signal)));
      item.append(attachments);
    }
    list.append(item);
  }
  resultsElement.replaceChildren(list);
  boardLayout = observeLibraryBoard(list);
  boardLayout.update();
}

// 結果の高さに合わせて、ChatGPT内の表示領域を更新する。
function reportSize() {
  if (initialized) send("ui/notifications/size-changed", {
    width: document.documentElement.clientWidth,
    height: Math.ceil(widgetElement.getBoundingClientRect().height),
  });
}

// 初期化の応答と検索結果は親フレームからのみ受け取る。
const initializeId = ++requestId;
window.addEventListener("message", ({ source, data }) => {
  if (source !== window.parent || data?.jsonrpc !== "2.0") return;
  if (data.id === initializeId && data.result) {
    initialized = true;
    hostSupportsLinks = Boolean(data.result.hostCapabilities?.openLinks);
    send("ui/notifications/initialized");
    reportSize();
  } else if (data.method === "ui/notifications/tool-result") {
    lastResult = data.params?._meta;
    flushSync(() => render(lastResult));
  } else if (data.method === "ui/resource-teardown") {
    releaseCards();
    window.parent.postMessage({ jsonrpc: "2.0", id: data.id, result: {} }, "*");
  }
});
new ResizeObserver(reportSize).observe(widgetElement);
send("ui/initialize", {
  appInfo: { name: t("MITAMA POKKEの検索結果"), version: "1.0.0" },
  appCapabilities: { availableDisplayModes: ["inline"] },
  protocolVersion: "2026-01-26",
}, initializeId);
