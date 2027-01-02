import { t, translateError } from "./messages.js";
import { formatNoteLabels } from "../note-labels.js";
import { noteImagePath } from "../note-image-path.js";
import { composeSharedNoteBody, NOTE_MIME_TYPES, serializeEditedNote } from "../document-view.js";
import { DOCUMENT_ID, DOCUMENT_LINK_KEY, documentLink } from "../document-link.js";
import { shareComposerPath, shareComposerResumeKey, webShareResumeKey } from "../share-composer-link.js";
import { renderImportHistory, renderLabelNavigation, renderLibraryCards } from "./library-ui.jsx";
import { matchLocation } from "./library-card.jsx";
import { observeLibraryBoard } from "./library-board.js";
import { renderPdfThumbnail } from "./pdf-thumbnail.js";
import { setupAttachmentPreview } from "./attachment-preview.js";
import { projectRichNote } from "./rich-note-content.js";
import { setupRichNoteEditor } from "./rich-note-editor.js";
import { setupShareInbox } from "./share-ui.js";
import { finishReceivedShare, rememberShareUploads } from "./share-inbox.js";
import { renderVideoThumbnail } from "./video-thumbnail.js";
import { attachmentDocumentFormat, attachmentMedia } from "../attachment-types.js";
import { fileTypeIcon } from "./file-type-icon.js";
import { setupLabelAutocomplete } from "./label-autocomplete.jsx";

// 新規メモの保存とダウンロードに使うファイル名。
// 新しいメモのファイル名だけを表示言語に合わせる。
const NOTE_FILE_NAMES = { text: t("メモ") + ".txt", markdown: t("メモ") + ".md", html: t("メモ") + ".html" };

// 背景で始まり背景で終わったクリックだけを、既存の閉じる操作へ渡す。
function setupModalBackdrop(dialog, close) {
  let backdropPointer;
  let backdropClick = false;

  // ネイティブの背景への入力はダイアログに届くので、表示枠の外側を判定する。
  function isBackdrop(event, point = event) {
    if (event.target !== dialog || !dialog.matches(":modal")) return false;
    const { top, left, right, bottom } = dialog.getBoundingClientRect();
    return point.clientX < left || point.clientX >= right || point.clientY < top || point.clientY >= bottom;
  }

  dialog.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary) return;
    backdropPointer = event.button === 0 && isBackdrop(event) ? event.pointerId : undefined;
    backdropClick = false;
  });
  dialog.addEventListener("pointerup", (event) => {
    if (!event.isPrimary) return;
    backdropClick = backdropPointer === event.pointerId && isBackdrop(event);
    backdropPointer = undefined;
  });
  dialog.addEventListener("pointercancel", (event) => {
    if (backdropPointer === event.pointerId) backdropPointer = undefined;
  });
  dialog.addEventListener("click", (event) => {
    const shouldClose = backdropClick && isBackdrop(event);
    backdropClick = false;
    if (!shouldClose) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    close.click();
  }, { capture: true });

  // 背景でのスクロール入力を止め、モーダル内のスクロールや拡大は各表示に任せる。
  dialog.addEventListener("wheel", (event) => {
    if (isBackdrop(event)) event.preventDefault();
  }, { passive: false });
  dialog.addEventListener("touchmove", (event) => {
    if (event.touches[0] && isBackdrop(event, event.touches[0])) event.preventDefault();
  }, { passive: false });
  dialog.addEventListener("close", () => {
    backdropPointer = undefined;
    backdropClick = false;
  });
}

// 認証、検索、編集と取り込みを既存のローカルAPIにつなぐ。
export function startWorkspace() {
  // 画面の各要素をフォーム名で参照する。
  const element = (id) => document.getElementById(id);

  for (const close of document.querySelectorAll("dialog [data-modal-close]")) {
    setupModalBackdrop(close.closest("dialog"), close);
  }

  // 一覧などから動的に作る操作にも同じSVG定義を使う。
  function uiIcon(name, className = "ui-icon") {
    const namespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(namespace, "svg");
    svg.classList.add(className);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const use = document.createElementNS(namespace, "use");
    use.setAttribute("href", "#icon-" + name);
    svg.append(use);
    return svg;
  }

  // APIから返る索引状態を画面表示に変換する。
  const stateLabels = {
    pending: t("索引化を待っています"),
    processing: t("本文を索引化しています"),
    indexed: t("本文を検索できます"),
    skipped: t("原本を保存しました。この形式の本文は検索対象外です"),
    failed: t("索引化に失敗しました"),
    not_indexed: t("索引化されていません"),
    unavailable: t("索引の状態を取得できません"),
  };
  const waiting = new Set(["pending", "processing"]);
  const retryable = new Set(["failed", "unavailable", "not_indexed"]);
  const semanticEnabled = document.body.dataset.semantic === "true";
  const requireToken = document.body.dataset.requireToken === "true";
  const accessAuth = document.body.dataset.accessAuth === "true";
  const standaloneOwner = document.body.dataset.standaloneOwner === "true";
  const apiPrefix = document.body.dataset.webApiPrefix ?? "";
  const uploadLimit = Number(document.body.dataset.uploadLimit) || Infinity;
  // 小さな添付はメモのフォームに含め、大きな添付は先に分割送信する。
  const inlineUploadBytes = 8 * 1024 ** 2;
  const pdfPreviewBytes = 32 * 1024 ** 2;
  const uploadedDraftFiles = new WeakMap();
  let webToken = "";
  let newDocument;
  let registrationIndex;
  let importRunning = false;
  let importJobs = [];
  let importSubmitting = false;
  let importRefreshing;
  let importPollTimer;
  let importRevision = 0;
  // 応答や進捗が止まったまま待ち続けない。
  const importTimeout = 120_000;
  const importSources = {
    auto: t("自動判定"),
    "google-keep": "Google Keep",
    evernote: "Evernote",
    notion: "Notion",
    "apple-notes": "Apple Notes",
    onenote: "OneNote",
  };
  const zipSources = ["google-keep", "notion", "apple-notes", "onenote"];

  // 同一オリジンのAPIに、環境に応じた認証情報を送る。
  function apiHeaders(values) {
    const headers = new Headers(values);
    if (webToken) headers.set("authorization", "Bearer " + webToken);
    if (accessAuth) headers.set("X-Requested-With", "XMLHttpRequest");
    else if (!requireToken) headers.set("x-mitamapokke-local-preview", "1");
    return headers;
  }

  // ファイル送信と通常のAPIで認証エラー・サーバーエラーの表示を揃える。
  function apiResult(status, result) {
    if (status < 200 || status >= 300) {
      const error = new Error(status === 401
        ? (accessAuth ? t("ログインし直してください。") : t("Webアクセストークンを確認してください。"))
        : result?.error ? translateError(locale, result.error) : t("操作に失敗しました。"));
      error.status = status;
      throw error;
    }
    if (!result) throw new Error(t("処理結果を取得できませんでした。"));
    return result;
  }

  // 同一オリジンのAPIにJSONを要求する。
  async function request(path, options) {
    const headers = apiHeaders(options?.headers);
    const response = await fetch(apiPrefix + path, { ...options, headers, mode: "same-origin", cache: "no-store" });
    if (path.startsWith("/api/imports/") && response.status === 503
        && response.headers.get("content-type")?.includes("text/html")) {
      const body = await response.text();
      const limited = /(?:Error code|error code|error-code[^>]*>)\s*1102\b/.test(body);
      const error = new Error(limited ? t("CloudflareのCPU時間制限で取り込みが中断しました（1102）。")
        : t("サーバーが取り込み処理に応答できませんでした（HTTP 503）。"));
      throw error;
    }
    return apiResult(response.status, await response.json().catch(() => null));
  }

  // 状況メッセージの内容と色を更新する。
  function showStatus(id, message, error = false) {
    const target = element(id);
    target.textContent = translateError(locale, message);
    target.dataset.error = String(error);
  }

  const libraryView = { trash: false, label: "", includeDescendants: false, offset: null, sequence: 0 };
  const libraryBrowser = element("library-browser");
  const libraryDropConfirm = element("library-drop-confirm");
  const libraryDropList = element("library-drop-files");
  let libraryDropFiles = [];
  let libraryDropRunning = false;
  let librarySync;
  let activeDocument;
  let activeDocumentDetails;
  let documentMenuView;
  let pressedMenuTrigger;
  let pendingDocumentExit;
  let documentOpening = 0;
  let attachmentDetail;
  const documentDialog = element("document-dialog");
  const attachmentDialog = element("attachment-detail");
  const attachmentAddNote = element("attachment-detail-add-note");
  const attachmentDetailLabelField = element("attachment-detail-label-field");
  const attachmentDetailLabels = element("attachment-detail-labels");
  let libraryLabels = [];
  const refreshLabelSuggestions = [element("document-labels"), attachmentDetailLabels].map((input) =>
    setupLabelAutocomplete(input, element(`${input.id}-suggestions`), () => libraryLabels));
  const attachmentDetailSave = element("attachment-detail-save");
  const attachmentParent = element("attachment-detail-parent");
  const attachmentParents = element("attachment-detail-parents");
  const attachmentInformation = element("attachment-detail-information");
  const attachmentDownload = element("attachment-detail-download");
  const attachmentTrash = element("attachment-detail-trash");
  const attachmentRetry = element("attachment-detail-retry");
  const documentMenu = element("document-menu");
  const menuCopyLink = element("document-copy-link");
  const noteInformation = element("note-information");
  const noteParent = element("note-parent");
  const notePin = element("note-pin");
  const noteCopyContent = element("note-copy-content");
  const noteCopyLink = element("note-copy-link");
  const noteDownload = element("note-download");
  const noteTrash = element("note-trash");
  const attachmentDrop = element("document-attachment-drop");
  const attachmentDropHint = element("document-attachment-drop-hint");
  let attachmentDragDepth = 0;
  let noteDraft;
  const richHost = element("document-rich-editor");
  const noteFormatControls = document.querySelectorAll("[data-note-format]");
  const richEditor = setupRichNoteEditor({
    host: richHost,
    resolveImage(src, linked = false) {
      const path = !linked && noteDraft?.note.preserveLayout ? noteImagePath(src) : undefined;
      const file = noteDraft?.note.attachments?.find((attachment) => {
        if (!attachment.downloadUrl || noteDraft.removedAttachments.has(attachment)) return false;
        if (attachment.imageReferences?.includes(src?.trim())) return true;
        return !linked && (attachment.path === path || attachment.path === src
          || attachment.path.split("/").map(encodeURIComponent).join("/") === src);
      });
      return file ? localOriginalUrl(file.downloadUrl) : null;
    },
  });
  // 添付の取得と描画は、カードが表示されている間だけ保持する。
  const attachmentCards = new Map();
  const attachmentPreview = setupAttachmentPreview({ request, localOriginalUrl, placeholder: attachmentPlaceholder });
  let filePreview;
  let searchMatches = [];
  let libraryItems = [];
  let searchSequence = 0;
  let searchParameters;
  let librarySort;
  let libraryPollTimer;
  let libraryPolling = false;
  let displayedRevision;
  let checkedNote;
  const libraryPollInterval = 30_000; // 表示中に外部の変更を確認する間隔。
  const locale = document.documentElement.lang;
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const numberFormat = new Intl.NumberFormat(locale);
  const listFormat = new Intl.ListFormat(locale);
  const textOrder = new Intl.Collator("ja-JP", { sensitivity: "base" });
  const boardLayouts = new Map();

  // 配置を監視し、描画されたカードが変わったときに監視対象を更新する。
  function watchBoard(board, immediate = false) {
    if (!boardLayouts.has(board)) boardLayouts.set(board, observeLibraryBoard(board));
    boardLayouts.get(board).update(immediate);
  }

  // 更新後も残る項目から、ヘッダー直下に近い表示位置を記録する。
  function captureResultsScroll(container, items, changedId) {
    const headerBottom = document.querySelector(".site-header").getBoundingClientRect().bottom;
    const scrollY = window.scrollY;
    if (scrollY <= 0) return { scrollY: 0 };
    const remaining = new Set(items.map(({ id }) => id));
    let anchor;
    for (const card of container.children) {
      const id = card.dataset.itemId;
      if (!remaining.has(id)) continue;
      const { top, bottom } = card.getBoundingClientRect();
      const visible = bottom > headerBottom && top < window.innerHeight;
      // 更新で先頭などに移動した項目より、近くにあった他の項目を優先する。
      const priority = id === changedId ? 2 : visible ? 0 : 1;
      const distance = visible ? Math.abs(top - headerBottom) : Math.min(
        Math.abs(bottom - headerBottom), Math.abs(top - window.innerHeight),
      );
      if (!anchor || priority < anchor.priority || (priority === anchor.priority && distance < anchor.distance)) {
        anchor = { id, top, priority, distance };
      }
    }
    return { anchor, scrollY };
  }

  // 配置が決まってから同じ項目の高さに戻し、項目がなければ元の座標を使う。
  function restoreResultsScroll(container, { anchor, scrollY }) {
    const card = anchor && [...container.children].find(({ dataset }) => dataset.itemId === anchor.id);
    const top = card?.getBoundingClientRect().top;
    const current = window.scrollY;
    const target = top === undefined ? scrollY : current + top - anchor.top;
    if (target !== current) window.scrollTo({ top: target, behavior: "instant" });
  }

  // 初回は既存の原本を取り込み、再登録せずに一覧へ表示する。
  async function ensureLibrary() {
    librarySync ??= (async () => {
      while (!(await request("/api/library/sync", { method: "POST" })).complete) {
        showStatus("library-status", t("保存済みの資料を一覧に追加しています…"));
      }
    })().catch((error) => {
      librarySync = null;
      throw error;
    });
    await librarySync;
  }

  // 選んだ表示範囲と並べ替えを維持し、遅い応答で画面を巻き戻さない。
  async function refreshLibrary({ append = false, background = false, refresh = background, changedId } = {}) {
    if (!append && !background) displayedRevision = undefined;
    const sequence = ++libraryView.sequence;
    const list = element("library-items");
    const more = element("library-more");
    const previousCount = refresh ? libraryItems.length : 0;
    const options = background ? { signal: AbortSignal.timeout(15_000) } : undefined;
    if (!background) more.disabled = true;
    if (!append && !refresh) {
      libraryItems = [];
      renderCards(list, libraryItems);
      more.hidden = true;
      showStatus("library-status", t("資料を読み込んでいます…"));
    }
    try {
      await ensureLibrary();
      if (sequence !== libraryView.sequence) return false;
      const params = new URLSearchParams({
        view: libraryView.trash ? "trash" : "all",
        label: libraryView.label,
        includeDescendants: libraryView.includeDescendants ? "1" : "0",
        sort: element("library-sort").value,
        direction: element("library-direction").value,
        offset: append ? libraryView.offset : 0,
      });
      const { items, labels, nextOffset } = await request("/api/library?" + params, options);
      if (sequence !== libraryView.sequence) return false;
      let offset = nextOffset;
      while (offset !== null && items.length < previousCount) {
        params.set("offset", offset);
        const page = await request("/api/library?" + params, options);
        if (sequence !== libraryView.sequence) return false;
        items.push(...page.items);
        offset = page.nextOffset;
      }
      if ((refresh && element("library-browser").hidden) || (background && !canRefreshResults())) return false;
      const scroll = refresh ? captureResultsScroll(list, items, changedId) : undefined;
      renderLabelNavigation(element("library-labels"), labels, libraryView.label,
        (label, includeDescendants) => openLibrary(false, label, includeDescendants));
      if (labels.length !== libraryLabels.length || labels.some((label, index) => label !== libraryLabels[index])) {
        libraryLabels = labels;
        for (const refresh of refreshLabelSuggestions) refresh();
      }
      libraryItems = append ? [...libraryItems, ...items] : items;
      renderCards(list, libraryItems, refresh);
      libraryView.offset = offset;
      more.hidden = offset === null;
      showStatus("library-status", list.children.length ? "" :
        libraryView.trash ? t("ゴミ箱は空です。") : t("表示する資料はありません。"));
      if (scroll) restoreResultsScroll(list, scroll);
      return true;
    } catch (error) {
      if (!background && sequence === libraryView.sequence) showStatus("library-status", error.message, true);
      return false;
    } finally {
      if (!background && sequence === libraryView.sequence) more.disabled = false;
    }
  }

  // 検索から戻る際も、選んでいたラベルまたはゴミ箱を開く。
  function openLibrary(trash = false, label = "", includeDescendants = false) {
    if (librarySort) {
      element("library-sort").value = librarySort.sort;
      element("library-direction").value = librarySort.direction;
      librarySort = undefined;
    }
    element("sort-similarity").hidden = true;
    searchSequence += 1;
    searchParameters = undefined;
    searchMatches = [];
    libraryView.trash = trash;
    libraryView.label = label;
    libraryView.includeDescendants = includeDescendants;
    element("library-title").textContent = trash ? t("ゴミ箱") : label || t("すべての資料");
    element("library-all").setAttribute("aria-current", !trash && !label ? "page" : "false");
    element("library-trash").setAttribute("aria-current", trash ? "page" : "false");
    element("library-browser").hidden = false;
    element("library-search").hidden = true;
    element("search-modes").hidden = true;
    element("board-compose").hidden = trash;
    element("trash-actions").hidden = !trash;
    element("library-back").hidden = true;
    element("search-button").disabled = false;
    element("query").value = "";
    refreshLibrary();
  }

  // ドロップを受け付けるのは「すべての資料」の一覧を表示している間だけ。
  function canDropLibraryFiles() {
    return !libraryBrowser.hidden && !libraryView.trash && !libraryView.label
      && !libraryDropRunning && !document.querySelector("dialog:modal");
  }

  libraryBrowser.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    const acceptsDrop = canDropLibraryFiles();
    event.dataTransfer.dropEffect = acceptsDrop ? "copy" : "none";
    libraryBrowser.toggleAttribute("data-file-over", acceptsDrop);
  });
  libraryBrowser.addEventListener("dragleave", (event) => {
    if (!(event.relatedTarget instanceof Node) || !libraryBrowser.contains(event.relatedTarget)) {
      libraryBrowser.removeAttribute("data-file-over");
    }
  });
  libraryBrowser.addEventListener("drop", (event) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    libraryBrowser.removeAttribute("data-file-over");
    if (!canDropLibraryFiles()) return;
    const { items, files } = event.dataTransfer;
    libraryDropFiles = items.length ? Array.from(items)
      .filter((item) => item.kind === "file" && !item.webkitGetAsEntry?.()?.isDirectory)
      .map((item) => item.getAsFile()).filter(Boolean) : Array.from(files);
    if (!libraryDropFiles.length) return;
    libraryDropList.replaceChildren(...libraryDropFiles.map((file) => {
      const row = document.createElement("li");
      row.textContent = file.name;
      return row;
    }));
    libraryDropConfirm.showModal();
  });
  libraryDropConfirm.addEventListener("close", () => {
    if (libraryDropConfirm.open) return;
    libraryDropFiles = [];
    libraryDropList.replaceChildren();
  });
  element("confirm-library-drop").addEventListener("click", registerDroppedLibraryFiles);

  const trashConfirm = element("trash-confirm");
  const confirmEmptyTrash = element("confirm-empty-trash");
  const cancelEmptyTrash = element("cancel-empty-trash");

  element("empty-trash").addEventListener("click", (event) => {
    if (!libraryView.trash || trashConfirm.open) return;
    event.currentTarget.focus({ preventScroll: true });
    showStatus("trash-confirm-status", "");
    trashConfirm.showModal();
  });
  trashConfirm.addEventListener("cancel", (event) => {
    if (confirmEmptyTrash.disabled) event.preventDefault();
  });
  confirmEmptyTrash.addEventListener("click", emptyTrash);

  // 確認時点の対象をサーバー側のバッチで処理し、同じゴミ箱の一覧を再表示する。
  async function emptyTrash() {
    if (confirmEmptyTrash.disabled) return;
    confirmEmptyTrash.disabled = cancelEmptyTrash.disabled = true;
    showStatus("trash-confirm-status", t("ゴミ箱を空にしています…"));
    let batch;
    try {
      do {
        const params = batch ? "?before=" + batch.before : "";
        batch = await request("/api/library/trash/empty" + params, { method: "POST" });
      } while (batch.more);
      await refreshDocumentResults();
      trashConfirm.close();
    } catch (error) {
      await refreshDocumentResults();
      showStatus("trash-confirm-status", error.message, true);
    } finally {
      confirmEmptyTrash.disabled = cancelEmptyTrash.disabled = false;
      if (trashConfirm.open) cancelEmptyTrash.focus();
    }
  }

  // 表示形式を切り替えても、一覧の範囲と並べ替えは保つ。
  function setLibraryLayout(layout) {
    element("library-items").dataset.layout = layout;
    element("results").dataset.layout = layout;
    watchBoard(element("library-items"));
    watchBoard(element("results"));
    element("library-cards").setAttribute("aria-pressed", String(layout === "cards"));
    element("library-list").setAttribute("aria-pressed", String(layout === "list"));
  }

  // 一覧の形式名を、代表的なファイル形式では読みやすく表示する。
  function fileType(item) {
    const names = {
      "text/plain": t("プレーンテキスト"), "text/markdown": "Markdown", "text/html": "HTML",
      "application/pdf": "PDF", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Excel",
    };
    return names[item.mimeType] || item.mimeType;
  }

  // Reactでカードを更新した後、カードの寸法を計測する。
  function renderCards(container, items, immediate = false) {
    if (documentMenuView && container.contains(documentMenuView.trigger)) closeDocumentMenu();
    renderLibraryCards(container, items, {
      formatLocation: matchLocation, imageUrl: localOriginalUrl, videoUrl: videoThumbnailUrl,
      loadNotePreview: loadLibraryNotePreview,
      onOpen: openLibraryItem, onMenu: openDocumentMenu,
    });
    watchBoard(container, immediate);
  }

  // 表示中の資料をゴミ箱へ移動するか、元の一覧へ戻す。
  async function changeDocumentTrash(view) {
    const { item, trigger } = view;
    const opening = documentOpening;
    const editing = trigger === noteTrash;
    const fromAttachment = trigger === attachmentTrash;
    const trash = fromAttachment || editing ? trigger : element("document-trash");
    if (trash.disabled) return;
    trash.disabled = true;
    try {
      await request("/api/library/" + item.id, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ trashed: !item.trashedAt }),
      });
      if (documentMenuView === view) closeDocumentMenu();
      if (editing && opening === documentOpening && documentDialog.open) documentDialog.close();
      if (fromAttachment && attachmentDetail === view && attachmentDialog.open) attachmentDialog.close();
      await refreshAfterLocalDocumentChange(item.id);
    } catch (error) {
      if (editing && opening === documentOpening && documentDialog.open) showStatus("document-status", error.message, true);
      else if (fromAttachment && attachmentDetail === view && attachmentDialog.open) showStatus("attachment-detail-status", error.message, true);
      else if (documentMenuView === view && documentMenu.matches(":popover-open")) showStatus("document-menu-status", error.message, true);
    } finally {
      trash.disabled = false;
    }
  }

  // 専用ダイアログに表示するファイル情報を組み立てる。
  function renderDocumentInformation(item) {
    const values = [
      [t("ID"), item.id],
      [t("ファイル名"), item.fileName],
      [t("作成日"), item.createdAt == null ? "" : dateFormat.format(item.createdAt)],
      [t("更新日"), item.updatedAt == null ? "" : dateFormat.format(item.updatedAt)],
      [t("ファイル形式"), fileType(item)],
      [t("サイズ"), item.size == null ? "" : t("{count} バイト", { count: numberFormat.format(item.size) })],
    ];
    const list = element("document-meta");
    list.replaceChildren();
    for (const [name, value] of values) {
      if (!value) continue;
      const title = document.createElement("dt");
      const detail = document.createElement("dd");
      title.textContent = name;
      detail.textContent = value;
      list.append(title, detail);
    }

    const table = element("document-search-details");
    const matches = item.matchDetails?.slice(0, 1) ?? [];
    table.hidden = !matches.length;
    const rows = matches.map(({ similarity, partialMatch }) => {
      const row = document.createElement("tr");
      const score = document.createElement("td");
      score.textContent = similarity === null ? t("未計算") : similarity.toFixed(6);
      const partial = document.createElement("td");
      partial.textContent = partialMatch ? t("一致あり") : t("一致なし");
      row.append(score, partial);
      return row;
    });
    table.tBodies[0].replaceChildren(...rows);
  }

  // メニューを閉じたときは開閉ボタンの状態も戻す。
  function closeDocumentMenu(restoreFocus = false) {
    if (!documentMenu.matches(":popover-open")) return;
    documentMenu.hidePopover();
    documentMenuView.trigger.setAttribute("aria-expanded", "false");
    if (restoreFocus) documentMenuView.trigger.focus();
  }

  // ボタンの近くで、画面に収まる側へプルダウンを配置する。
  function positionDocumentMenu() {
    if (!documentMenu.matches(":popover-open")) return;
    const { trigger } = documentMenuView;
    if (!trigger.isConnected) {
      closeDocumentMenu();
      return;
    }
    const { clientWidth: width, clientHeight: height } = document.documentElement;
    const anchor = trigger.getBoundingClientRect();
    const gap = 6;
    const margin = 8;
    if (anchor.bottom < 0 || anchor.top > height) {
      closeDocumentMenu();
      return;
    }
    const below = height - anchor.bottom - gap - margin;
    const above = anchor.top - gap - margin;
    const opensBelow = below >= documentMenu.scrollHeight || below >= above;
    documentMenu.style.maxHeight = Math.max(0, Math.min(height * .65, opensBelow ? below : above)) + "px";
    const panel = documentMenu.getBoundingClientRect();
    documentMenu.style.left = Math.max(margin, Math.min(anchor.right - panel.width, width - panel.width - margin)) + "px";
    documentMenu.style.top = (opensBelow ? anchor.bottom + gap : anchor.top - gap - panel.height) + "px";
  }

  // 一覧と検索結果から資料の操作メニューを開く。
  function openDocumentMenu(item, trigger, keyboard = false) {
    if (!trigger?.isConnected) return;
    const sameTrigger = (documentMenu.matches(":popover-open") && documentMenuView.trigger === trigger)
      || (!keyboard && pressedMenuTrigger === trigger);
    pressedMenuTrigger = null;
    closeDocumentMenu();
    if (sameTrigger) return;
    const details = request("/api/files/" + item.id);
    const view = { item, trigger, details };
    documentMenuView = view;
    const host = trigger.closest("dialog") ?? element("app");
    if (documentMenu.parentElement.parentElement !== host) host.append(documentMenu.parentElement);
    const trash = element("document-trash");
    trash.replaceChildren(uiIcon(item?.trashedAt ? "restore" : "trash"), item?.trashedAt ? t("復元") : t("ゴミ箱に移動"));
    trash.hidden = !item || item.manageable === 0;
    const download = element("document-download");
    download.hidden = true;
    menuCopyLink.hidden = !isNoteItem(item) || Boolean(item.trashedAt);
    showStatus("document-menu-status", "");
    documentMenu.showPopover();
    trigger.setAttribute("aria-expanded", "true");
    positionDocumentMenu();
    if (keyboard) {
      [...documentMenu.querySelectorAll("button, select, summary, a[href]")]
        .find((control) => control.getClientRects().length)?.focus({ preventScroll: true });
    }
    details?.then((metadata) => {
      if (documentMenuView !== view || !documentMenu.matches(":popover-open")) return;
      setupDownload(download, metadata);
      download.hidden = false;
      positionDocumentMenu();
    }, (error) => {
      if (documentMenuView !== view || !documentMenu.matches(":popover-open")) return;
      showStatus("document-menu-status", error.message, true);
      positionDocumentMenu();
    });
  }

  // 一覧でもメニューでも、既存のメモとして開ける資料を同じ条件で判定する。
  function isNoteItem(item) {
    return item.manageable !== 0 && (item.noteFormat || ["text/plain", "text/markdown", "text/html"].includes(item.mimeType));
  }

  // カードに表示した表紙画像も、カードが示す資料を開く。
  function openLibraryItem(item, trigger, loadedFile) {
    if (isNoteItem(item)) return openDocument(item, trigger, loadedFile);
    return openAttachmentDetail(item, loadedFile);
  }

  // HTTPのローカル画面でも、現在のメニューやモーダル内でコピーできるようにする。
  function copyInCurrentView(text, trigger, html) {
    const field = document.createElement("textarea");
    field.className = "visually-hidden";
    field.readOnly = true;
    field.value = text;
    const focus = document.activeElement;
    const host = trigger.closest("#document-menu, dialog") ?? element("app");
    if (html !== undefined) {
      field.addEventListener("copy", (event) => {
        if (!event.clipboardData) return;
        event.clipboardData.setData("text/plain", text);
        event.clipboardData.setData("text/html", html);
        event.preventDefault();
      }, { once: true });
    }
    host.append(field);
    try {
      field.focus({ preventScroll: true });
      field.select();
      return document.execCommand("copy");
    } finally {
      field.remove();
      if (focus?.isConnected) focus.focus({ preventScroll: true });
    }
  }

  // 書式付き本文は、貼り付け先に合わせて使えるように表示用HTMLと原文を同時にコピーする。
  async function copyText(text, trigger, html) {
    try {
      if (html !== undefined && navigator.clipboard?.write && typeof ClipboardItem === "function") {
        await navigator.clipboard.write([new ClipboardItem({
          "text/plain": new Blob([text], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
        })]);
        return true;
      }
      if (html === undefined && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    try {
      return copyInCurrentView(text, trigger, html);
    } catch {
      return false;
    }
  }

  // MCPからの直接リンクも、一覧カードと同じメモ・添付画面へ渡す。
  async function openLinkedDocument() {
    let id = new URL(location.href).searchParams.get("open");
    try {
      id ??= sessionStorage.getItem(DOCUMENT_LINK_KEY);
      sessionStorage.removeItem(DOCUMENT_LINK_KEY);
    } catch {}
    if (!DOCUMENT_ID.test(id ?? "")) return;
    try {
      const file = await request("/api/files/" + id + "?web=1");
      const item = { ...file, ...file.webItem };
      item.mimeType ??= file.mimeType;
      if (item.trashedAt) {
        showStatus("library-status", t("アイテムがゴミ箱に入っています。"), true);
        return;
      }
      await openLibraryItem(item, element("library-all"), file);
    } catch (error) {
      showStatus("library-status", error.message, true);
    }
  }

  // 添付画面はプレビューや参照元のメモが上に重なっている間も保持する。
  async function openAttachmentDetail(item, loadedFile) {
    closeDocumentMenu();
    const body = element("attachment-detail-body");
    attachmentDetail?.preview?.dispose();
    const view = { item, trigger: attachmentTrash };
    attachmentDetail = view;
    body.classList.remove("document-media-file");
    body.textContent = t("資料を読み込んでいます…");
    attachmentDetailLabelField.hidden = true;
    attachmentDetailLabels.value = "";
    attachmentDetailLabels.disabled = false;
    attachmentDetailSave.hidden = true;
    attachmentDetailSave.disabled = true;
    attachmentDialog.style.removeProperty("--document-media-ratio");
    for (const control of [attachmentAddNote, attachmentParent, attachmentInformation, attachmentDownload, attachmentTrash, attachmentRetry]) {
      control.hidden = true;
    }
    setAttachmentParentsVisible(false);
    showStatus("attachment-detail-status", "");
    showStatus("attachment-detail-index-status", "");
    if (!attachmentDialog.open) attachmentDialog.showModal();
    try {
      const file = loadedFile ?? await request("/api/files/" + item.id);
      if (attachmentDetail !== view || !attachmentDialog.open) return;
      view.file = file;
      view.item = { ...item, ...file, trashedAt: item.trashedAt ?? file.trashedAt };
      view.preview = renderFileCard(body, attachmentDialog, file);
      const editable = item.manageable !== 0 && !view.item.trashedAt;
      view.initialLabels = formatNoteLabels(view.item.labels ?? []);
      attachmentDetailLabels.value = view.initialLabels;
      attachmentDetailLabelField.hidden = !editable;
      attachmentDetailSave.hidden = !editable;
      attachmentDetailSave.disabled = true;
      updateAttachmentParents(file.parentNotes);
      attachmentAddNote.hidden = item.manageable === 0 || Boolean(view.item.trashedAt);
      attachmentInformation.hidden = attachmentDownload.hidden = false;
      setupDownload(attachmentDownload, file, "attachment-detail-status");
      attachmentTrash.hidden = item.manageable === 0;
      attachmentTrash.title = view.item.trashedAt ? t("復元") : t("ゴミ箱に移動");
      attachmentTrash.setAttribute("aria-label", attachmentTrash.title);
      attachmentTrash.querySelector("use").setAttribute("href", view.item.trashedAt ? "#icon-restore" : "#icon-trash");
      showRegistrationIndex(file);
      if (indexing(file)) void monitorIndex(file);
    } catch (error) {
      if (attachmentDetail !== view || !attachmentDialog.open) return;
      body.replaceChildren();
      showStatus("attachment-detail-status", error.message, true);
    }
  }

  // ファイル詳細で変更したラベルを保存し、成功したら詳細画面を閉じる。
  async function saveAttachmentLabels() {
    const view = attachmentDetail;
    if (!view || attachmentDetailSave.disabled) return;
    attachmentDetailSave.disabled = true;
    attachmentDetailLabels.disabled = true;
    showStatus("attachment-detail-status", t("保存しています…"));
    try {
      await request("/api/library/" + view.item.id, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ labels: attachmentDetailLabels.value }),
      });
      showStatus("attachment-detail-status", t("保存しました。"));
      await new Promise(resolve => setTimeout(resolve, 250));
      if (attachmentDetail === view) {
        attachmentDialog.close();
        void refreshDocumentResults(view.item.id);
      }
    } catch (error) {
      attachmentDetailLabels.disabled = false;
      attachmentDetailSave.disabled = attachmentDetailLabels.value === view.initialLabels;
      const name = view.item.name ?? view.item.fileName ?? t("添付ファイル");
      showStatus("attachment-detail-status", t("{name} の保存に失敗しました。", { name }) + " " + error.message, true);
    }
  }

  // 画像と動画は縦横比を保ち、添付画面の本文領域に合わせる。
  function renderFileCard(body, dialog, file) {
    const { kind } = attachmentMedia(file.fileName, file.mimeType);
    const previewable = canPreviewAttachment(file.fileName, file.mimeType);
    const media = previewable && (kind === "image" || kind === "video");
    const gallery = document.createElement("ul");
    gallery.className = media ? "attachment-gallery document-file-gallery" : "attachment-gallery";
    gallery.setAttribute("aria-label", t("添付ファイル"));
    body.classList.toggle("document-media-file", media);
    const fit = media ? (width, height) => {
      if (width && height) dialog.style.setProperty("--document-media-ratio", width / height);
    } : undefined;
    const entry = createAttachmentCard(file, true, false, fit, previewable);
    gallery.append(entry.card);
    body.replaceChildren(gallery);
    return entry;
  }

  // ゴミ箱のメモは本文を開かず、復元できるメニューを表示する。
  async function openDocument(item, trigger = document.activeElement, loadedFile) {
    const format = Boolean(item.noteFormat) || ["text/plain", "text/markdown", "text/html"].includes(item.mimeType);
    if (format && item.trashedAt) {
      openDocumentMenu(item, trigger);
      return;
    }
    closeDocumentMenu();
    const opening = ++documentOpening;
    activeDocument = item;
    activeDocumentDetails = null;
    newDocument = null;
    if (registrationIndex?.id !== item.id) registrationIndex = null;
    noteDraft = null;
    richEditor.close();
    filePreview?.dispose();
    filePreview = null;
    element("document-title").textContent = t("メモ");
    const body = element("document-body");
    body.classList.remove("document-media-file");
    documentDialog.style.removeProperty("--document-media-ratio");
    const editable = !item.trashedAt && item.manageable !== 0;
    body.textContent = t("資料を読み込んでいます…");
    updateEditorControls();
    showStatus("document-status", "");
    if (registrationIndex?.id === item.id) showRegistrationIndex(registrationIndex);
    else showStatus("document-index-status", "");
    if (!documentDialog.open) documentDialog.showModal();
    try {
      const view = loadedFile ?? await request("/api/files/" + item.id);
      if (opening !== documentOpening || !documentDialog.open) return;
      const note = view.noteFormat || (format && view.size > 0 && view.size <= inlineUploadBytes)
        ? await request("/api/notes/" + item.id).catch((error) => {
          if (!view.noteFormat && error.status === 422) return null;
          throw error;
        }) : null;
      if (opening !== documentOpening || !documentDialog.open) return;
      activeDocumentDetails = view;
      if (note) {
        if (!editable || !note.editable || note.trashedAt) {
          documentDialog.close();
          openDocumentMenu({ ...item, trashedAt: note.trashedAt }, trigger);
          if (!note.trashedAt) showStatus("document-menu-status", t("このメモは本文を編集できません。"));
          return;
        }
        noteDraft = { note, format: note.format, pendingFiles: [], removedAttachments: new Set() };
        renderNoteBody();
        if (note.format === "text") body.focus();
        else richEditor.focus();
      } else {
        filePreview = renderFileCard(body, documentDialog, view);
        updateEditorControls();
      }
      showRegistrationIndex(view);
      if (indexing(view)) void monitorIndex(view);
    } catch (error) {
      if (opening === documentOpening && documentDialog.open) {
        body.replaceChildren();
        showStatus("document-status", error.message, true);
      }
    }
  }

  // ドロップしたファイルは、保存するまでメモの編集中の状態に保持する。
  function queueNoteFiles(files) {
    const draft = noteDraft;
    if (!draft || draft.saving || newDocument?.saving || newDocument?.share || newDocument?.mode === "file" || !files.length) return;
    const pending = [...new Set([...draft.pendingFiles, ...files])];
    if (pending.length > (newDocument?.sourceAttachment ? 11 : 12)) {
      showStatus("document-status", t("添付は一度に12件まで追加できます。"), true);
      return;
    }
    if (pending.some((file) => file.size > uploadLimit)) {
      showStatus("document-status", uploadLimitMessage(), true);
      return;
    }
    draft.pendingFiles = pending;
    renderAttachments();
    showStatus("document-status", "");
  }

  // ファイルタブの候補はメモの添付と分け、選択やドロップのたびに追加する。
  function queueRegistrationFiles(files) {
    const draft = newDocument;
    if (draft?.mode !== "file" || draft.saving || !files.length) return;
    const accepted = files.filter((file) => file.size <= uploadLimit);
    draft.files = [...new Set([...draft.files, ...accepted])];
    if (draft.files.length === 1 && fileNoteFormat(draft.files[0])) draft.noteFile = draft.files[0];
    updateEditorControls();
    showStatus("document-status", accepted.length === files.length ? "" : uploadLimitMessage(), accepted.length !== files.length);
  }

  // 保存前の添付を取り消すか、保存済みの添付を次の保存で外す。
  function removeAttachment(file, saved) {
    if (!noteDraft || noteDraft.saving || newDocument?.saving) return;
    if (newDocument?.share) {
      const { share } = newDocument;
      const index = share.attachments.indexOf(file);
      if (index === -1) return;
      share.attachments.splice(index, 1);
      renderAttachments();
      const adjacent = share.attachments[index] ?? share.attachments[index - 1];
      const nextFocus = attachmentCards.get(adjacent)?.remove ?? element("document-save");
      nextFocus.focus();
      return;
    }
    if (newDocument?.mode === "file") {
      newDocument.files = newDocument.files.filter((candidate) => candidate !== file);
      if (newDocument.noteFile === file) {
        newDocument.noteFile = undefined;
        for (const id of ["image-files", "image-folder"]) element(id).value = "";
      }
      if (newDocument.files.length === 1 && fileNoteFormat(newDocument.files[0])) {
        newDocument.noteFile = newDocument.files[0];
      }
      updateEditorControls();
      showStatus("document-status", "");
      return;
    }
    if (saved) {
      noteDraft.removedAttachments.add(file);
      if (!noteDraft.note.attachments.some((entry) => entry.path === file.path && !noteDraft.removedAttachments.has(entry))) {
        if (noteDraft.format !== "text") richEditor.removeImage(file.path, file.imageReferences);
      }
    } else {
      noteDraft.pendingFiles.splice(noteDraft.pendingFiles.indexOf(file), 1);
    }
    renderAttachments();
  }

  // 複合拡張子を優先し、共通アイコンには末尾の拡張子を添える。
  function attachmentPlaceholder(name, kind) {
    const { iconType, extension, showExtension } = fileTypeIcon(name, kind);
    const fallback = document.createElement("span");
    fallback.className = "attachment-placeholder";
    const icon = uiIcon("file-type-" + iconType, "attachment-file-icon");
    icon.setAttribute("viewBox", "0 0 16 16");
    fallback.append(icon);
    if (showExtension) {
      const label = document.createElement("span");
      label.className = "attachment-extension";
      label.textContent = extension;
      fallback.append(label);
    }
    return fallback;
  }

  // 対応するファイルだけにプレビュー操作を付ける。
  function canPreviewAttachment(name, type) {
    const { kind, mimeType } = attachmentMedia(name, type);
    if (kind === "audio" || kind === "video") return Boolean(document.createElement(kind).canPlayType(mimeType));
    return Boolean(kind || attachmentDocumentFormat(name));
  }

  // ファイル名と取り外しボタンを、保存前後で同じ位置に表示する。
  function createAttachmentCard(file, saved, removable = true, onFit, previewable = true) {
    const name = saved ? file.fileName : file.name;
    const type = saved ? file.mimeType : file.type;
    const { kind } = attachmentMedia(name, type);
    const card = document.createElement("li");
    const open = document.createElement(previewable ? "button" : "span");
    const caption = document.createElement("span");
    const filename = document.createElement("span");
    const fallback = attachmentPlaceholder(name, kind);
    const remove = document.createElement("button");
    const information = document.createElement("button");
    const controller = new AbortController();
    let objectUrl;
    let thumbnail;
    open.className = "attachment-open";
    open.title = name;
    if (previewable) {
      open.type = "button";
      open.setAttribute("aria-label", t("{name} をプレビュー", { name }));
      open.setAttribute("aria-haspopup", "dialog");
      open.setAttribute("aria-controls", "attachment-preview");
    }
    caption.className = "attachment-caption";
    filename.textContent = name;
    caption.append(filename);
    open.append(caption);
    remove.type = "button";
    remove.className = "attachment-remove";
    remove.title = t("{name} を外す", { name });
    remove.setAttribute("aria-label", remove.title);
    remove.append(uiIcon("close"));
    remove.addEventListener("click", () => removeAttachment(file, saved));
    card.append(fallback, open);
    if (removable) {
      information.type = "button";
      information.className = "attachment-information";
      information.title = t("インフォメーション");
      information.setAttribute("aria-label", information.title);
      information.setAttribute("aria-haspopup", "dialog");
      information.setAttribute("aria-controls", "document-information-dialog");
      information.append(uiIcon("info"));
      information.addEventListener("click", () => {
        const match = saved && activeDocument?.matchDetails?.find((detail) => detail.path === file.path);
        const item = saved ? { ...file, ...(match ? { matchDetails: [match] } : {}) }
          : { fileName: file.name, mimeType: file.type, size: file.size };
        openDocumentInformation({ item, trigger: information });
      });
      card.append(remove, information);
    }
    if (previewable && kind === "pdf" && file.size <= pdfPreviewBytes) {
      const canvas = document.createElement("canvas");
      thumbnail = canvas;
      canvas.hidden = true;
      canvas.setAttribute("aria-hidden", "true");
      card.prepend(canvas);
      const source = async () => {
        if (!saved) return file.arrayBuffer();
        const original = Date.parse(file.expiresAt) > Date.now() ? file : await request("/api/files/" + file.id);
        const response = await fetch(localOriginalUrl(original.downloadUrl), { signal: controller.signal, mode: "same-origin" });
        if (!response.ok) throw new Error(t("PDFを取得できませんでした。"));
        return response.arrayBuffer();
      };
      const density = Math.min(2, window.devicePixelRatio || 1);
      renderPdfThumbnail(canvas, source, 320 * density, controller.signal).then(() => {
        if (controller.signal.aborted) return;
        canvas.hidden = false;
        fallback.hidden = true;
        canvas.dispatchEvent(new Event("previewready"));
      }).catch(() => {
        if (!controller.signal.aborted) fallback.title = t("PDFのプレビューを表示できません");
      });
    } else if (previewable && kind === "image") {
      const preview = document.createElement("img");
      preview.alt = "";
      preview.hidden = true;
      preview.addEventListener("load", () => {
        preview.hidden = false;
        fallback.hidden = true;
        onFit?.(preview.naturalWidth, preview.naturalHeight);
      }, { signal: controller.signal });
      preview.addEventListener("error", () => { fallback.title = t("画像のプレビューを表示できません"); });
      if (saved) preview.src = localOriginalUrl(file.downloadUrl);
      else {
        objectUrl = URL.createObjectURL(file);
        preview.src = objectUrl;
      }
      card.prepend(preview);
    } else if (previewable && kind === "video") {
      const canvas = document.createElement("canvas");
      canvas.hidden = true;
      canvas.setAttribute("aria-hidden", "true");
      card.prepend(canvas);
      renderVideoThumbnail(card, canvas, (signal) => {
        if (saved) return videoThumbnailUrl(file, signal);
        objectUrl = URL.createObjectURL(file);
        return objectUrl;
      }, controller.signal).then(() => {
        if (controller.signal.aborted) return;
        canvas.hidden = false;
        fallback.hidden = true;
        onFit?.(canvas.width, canvas.height);
      }).catch(() => {
        if (!controller.signal.aborted) fallback.title = t("この動画のサムネイルを表示できません。");
      });
    }
    const entry = { card, open, remove, file, saved, thumbnail, previewable, dispose() {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      card.remove();
    } };
    if (previewable) {
      open.addEventListener("click", () => {
        const items = removable ? [...attachmentCards.values()].filter((card) => card.previewable) : [entry];
        attachmentPreview.open(items, file, open);
      });
    }
    return entry;
  }

  // サムネイルを再利用し、外した添付だけを解放する。
  function renderAttachments(draft = noteDraft) {
    const list = element("document-attachments");
    const registeringFiles = Boolean(draft) && newDocument?.mode === "file";
    const share = draft && newDocument?.share;
    const sourceAttachment = draft && newDocument?.sourceAttachment;
    const pending = draft?.pendingFiles ?? [];
    const saved = share?.receiptId ? [] : share?.attachments
      ?? draft?.note.attachments?.filter((file) => !draft.removedAttachments.has(file)) ?? [];
    const files = registeringFiles ? newDocument.files : share?.attachments ?? [...saved, ...pending];
    const visible = new Set(files);
    for (const [file, entry] of attachmentCards) {
      if (visible.has(file)) continue;
      entry.dispose();
      attachmentCards.delete(file);
    }
    attachmentDrop.hidden = !draft || Boolean(share && !files.length);
    list.hidden = !files.length;
    list.setAttribute("aria-label", registeringFiles ? t("登録するファイル") : t("添付ファイル"));
    const savedFiles = new Set(saved);
    for (const file of files) {
      if (!attachmentCards.has(file)) {
        const previewable = share || registeringFiles || file === sourceAttachment
          ? (savedFiles.has(file) ? canPreviewAttachment(file.fileName, file.mimeType) : canPreviewAttachment(file.name, file.type))
          : true;
        const entry = createAttachmentCard(file, savedFiles.has(file), true, undefined, previewable);
        if (file === sourceAttachment) entry.remove.remove();
        attachmentCards.set(file, entry);
        list.append(entry.card);
      }
      const entry = attachmentCards.get(file);
      const saving = Boolean(draft.saving || newDocument?.saving);
      entry.remove.disabled = saving;
      if ((registeringFiles || share) && entry.previewable) entry.open.disabled = saving;
    }
  }

  // 編集する本文とラベル欄を、保存済みのメモから復元する。
  function renderNoteBody() {
    const body = element("document-body");
    const labels = element("document-labels");
    labels.value = formatNoteLabels(noteDraft.note.labels);
    body.replaceChildren();
    if (noteDraft.format === "text") {
      noteNodes(body, noteDraft.note.nodes, new Map(noteDraft.note.attachments.map((file) => [file.path, file])));
    } else {
      richEditor.load(noteDraft.format, noteDraft.note.source ?? "", { answerLayout: noteDraft.note.preserveLayout });
    }
    updateEditorControls();
    noteDraft.initialContent = editorContent(noteDraft.format);
    noteDraft.initialLabels = labels.value;
  }

  // メモを開いている間は、保存中を除いて本文とラベルを編集できる。
  // 本文を描画し直さず、フッターだけにピン留めの状態を反映する。
  function updateNotePin() {
    const pinned = noteDraft?.note.pinnedAt != null;
    const label = pinned ? t("ピン留めを解除") : t("ピン留め");
    notePin.setAttribute("aria-pressed", String(pinned));
    notePin.setAttribute("aria-label", label);
    notePin.title = label;
    notePin.disabled = Boolean(noteDraft?.saving);
    notePin.setAttribute("aria-disabled", String(notePin.disabled || Boolean(noteDraft?.pinning)));
  }

  function updateEditorControls() {
    const file = newDocument?.mode === "file";
    const editing = Boolean(noteDraft) && !file;
    const saving = Boolean(noteDraft?.saving || newDocument?.saving);
    const format = noteDraft?.format ?? "text";
    const shared = Boolean(newDocument?.share);
    const body = element("document-body");
    const rich = editing && format !== "text";
    body.hidden = file || rich;
    richHost.hidden = !rich;
    element("plain-note-format").hidden = !editing || rich;
    richEditor.setEditable(rich && !saving);
    body.dataset.format = format;
    body.classList.toggle("note-editor", editing && !rich);
    body.setAttribute("aria-readonly", String(!editing || saving));
    if (editing && !rich && !saving) body.setAttribute("contenteditable", "plaintext-only");
    else body.removeAttribute("contenteditable");
    for (const select of noteFormatControls) {
      select.value = format;
      select.disabled = saving;
    }
    const draft = Boolean(newDocument && !file);
    noteParent.hidden = !activeDocumentDetails?.parentNotes?.length;
    noteInformation.hidden = !draft && !activeDocumentDetails;
    noteInformation.disabled = saving;
    const savedNote = Boolean(activeDocumentDetails && noteDraft?.note && isNoteItem(activeDocument) && !activeDocument.trashedAt);
    notePin.hidden = !savedNote;
    updateNotePin();
    noteCopyContent.hidden = !savedNote;
    noteCopyContent.disabled = saving;
    noteCopyLink.hidden = !savedNote;
    noteCopyLink.disabled = saving;
    element("document-draft-download").hidden = !draft;
    element("document-draft-download").disabled = saving;
    noteDownload.hidden = !activeDocumentDetails;
    if (activeDocumentDetails) setupDownload(noteDownload, activeDocumentDetails);
    const trashLabel = activeDocument?.trashedAt ? t("復元") : t("ゴミ箱に移動");
    noteTrash.hidden = !activeDocumentDetails || activeDocument?.manageable === 0;
    noteTrash.disabled = saving;
    noteTrash.title = trashLabel;
    noteTrash.setAttribute("aria-label", trashLabel);
    noteTrash.querySelector("use").setAttribute("href", activeDocument?.trashedAt ? "#icon-restore" : "#icon-trash");
    const fileNoteOptions = file && newDocument.files.length === 1 && Boolean(newDocument.noteFile);
    element("note-images").hidden = !fileNoteOptions;
    for (const id of ["image-files", "image-folder"]) element(id).disabled = saving;
    element("retry").hidden = !activeDocument || !canRetryIndex(activeDocument.id);
    element("document-create-tabs").hidden = !newDocument || shared || Boolean(newDocument.sourceAttachment);
    element("text-mode").disabled = saving;
    element("file-mode").hidden = shared;
    element("file-mode").disabled = saving;
    element("file-fields").hidden = !file;
    element("file").disabled = saving;
    element("document-label-field").hidden = !editing && !fileNoteOptions;
    element("document-labels").disabled = saving;
    element("document-save").hidden = !editing && !newDocument;
    element("document-save").disabled = saving;
    renderAttachments();
  }

  // 形式の変更は同じ本文欄で確認し、保存まで元の版を保持する。
  function changeDocumentFormat(format) {
    if (!noteDraft || noteDraft.saving || newDocument?.saving) return;
    const body = element("document-body");
    if (format !== noteDraft.format) {
      if (noteDraft.format === "text") {
        const paragraphs = document.createElement("div");
        for (const line of body.innerText.split(/\r?\n/)) {
          const paragraph = document.createElement("p");
          paragraph.append(line || document.createElement("br"));
          paragraphs.append(paragraph);
        }
        richEditor.load(format, body.innerText.trim() ? serializeEditedNote(paragraphs.innerHTML, format) : "");
      } else if (format === "text") {
        body.textContent = richEditor.convert("text");
        richEditor.close();
      } else {
        richEditor.load(format, richEditor.convert(format), { preserveMode: true });
      }
      noteDraft.format = format;
    }
    closeDocumentMenu();
    updateEditorControls();
    if (format === "text") body.focus();
    else richEditor.focus();
  }

  // 読み込み直後の欄の値を基準に、既存メモの変更を判定する。
  function documentLabelsChanged(draft) {
    return draft.initialLabels !== undefined && element("document-labels").value !== draft.initialLabels;
  }

  // 本文の形式も比べ、本文の文字が同じでも形式変更を検出する。
  function documentBodyChanged(draft, content = editorContent(draft.format)) {
    return draft.initialContent !== undefined && (draft.format !== draft.note.format || content !== draft.initialContent);
  }

  // 入力した本文を、新規保存と既存メモの編集で同じ形式に整える。
  function editorContent(format) {
    const body = element("document-body");
    if (format === "text") return body.innerText;
    return richEditor.source();
  }

  // 新規メモを保存時と同じ形式の本文ファイルに変換する。
  function createDraftNoteFile() {
    const format = noteDraft.format;
    const content = editorContent(format);
    const share = newDocument?.share;
    const body = share ? composeSharedNoteBody(content, share.summary, format) : content;
    return new File([body], NOTE_FILE_NAMES[format], { type: NOTE_MIME_TYPES[format] });
  }

  // 保存が確定した下書きを片付け、開いていた一覧や検索結果へ戻る。
  function closeSavedDocument() {
    noteDraft = null;
    newDocument = null;
    closeDocumentMenu();
    documentDialog.close();
  }

  // 一覧のラベルや検索語を維持したまま表示を更新する。
  function refreshDocumentResults(changedId) {
    const options = { refresh: true, changedId };
    return element("library-search").hidden ? refreshLibrary(options) : search(undefined, options);
  }

  // 操作直後の一覧更新に含まれた変更番号を記録し、同じ変更の再取得を防ぐ。
  async function refreshAfterLocalDocumentChange(changedId) {
    let revision;
    try {
      ({ revision } = await request("/api/library/revision", { signal: AbortSignal.timeout(10_000) }));
    } catch {}
    const refreshed = await refreshDocumentResults(changedId);
    if (refreshed && Number.isSafeInteger(revision)) displayedRevision = revision;
    return refreshed;
  }

  // 一覧の操作中やモーダルの表示中は、カードやメニューを差し替えない。
  function canRefreshResults() {
    return !document.hidden && !document.querySelector("dialog[open]") && !documentMenuView
      && !element("library-more").disabled && !element("search-button").disabled;
  }

  // 添付プレビューや確認画面が重なっている間は、開いているメモを差し替えない。
  function canRefreshOpenNote() {
    return !document.hidden && documentDialog.open && noteDraft && !newDocument && !noteDraft.saving && !noteDraft.pinning
      && !documentMenuView && document.querySelectorAll("dialog[open]").length === 1;
  }

  // 変更されたメモを表示中の画面に反映し、競合時は入力を残す。
  async function refreshOpenNote(revision) {
    if (!canRefreshOpenNote()) return;
    const draft = noteDraft;
    const pinnedAtOnRequest = draft.note.pinnedAt;
    const { id } = activeDocument;
    if (checkedNote?.draft === draft && checkedNote.revision === revision) return;
    let note;
    try {
      note = await request("/api/notes/" + id, { signal: AbortSignal.timeout(10_000) });
    } catch (error) {
      if (error.status !== 404) throw error;
    }
    if (noteDraft !== draft || !canRefreshOpenNote()) return;
    checkedNote = { draft, revision };
    if (note?.trashedAt) {
      showStatus("document-status", t("このメモは別の画面でゴミ箱に移動されました。"), true);
      return;
    }
    if (!note || !note.editable) {
      showStatus("document-status", t("別の画面でメモが変更されました。一覧から開き直してください。"), true);
      return;
    }
    if (draft.note.pinnedAt === pinnedAtOnRequest) {
      draft.note.pinnedAt = note.pinnedAt;
      updateNotePin();
    }
    const existingAttachments = draft.note.attachments;
    if (note.version === draft.note.version && note.updatedAt === draft.note.updatedAt
        && formatNoteLabels(note.labels) === formatNoteLabels(draft.note.labels)
        && note.attachments.length === existingAttachments.length
        && note.attachments.every((file, index) => file.id === existingAttachments[index].id && file.path === existingAttachments[index].path)) return;
    if (documentBodyChanged(draft) || documentLabelsChanged(draft) || draft.pendingFiles.length || draft.removedAttachments.size) {
      showStatus("document-status", t("別の画面でメモが更新されました。編集中の内容は保持しています。"), true);
      return;
    }
    draft.note = { ...note, pinnedAt: draft.note.pinnedAt };
    draft.format = note.format;
    renderNoteBody();
    showStatus("document-status", t("メモを更新しました。"));
  }

  // 表示中の検索条件や一覧のページ数を引き継いで読み直す。
  async function refreshVisibleResults(revision) {
    if (revision === displayedRevision || !canRefreshResults()) return;
    const options = { background: true };
    const refreshed = element("library-search").hidden ? await refreshLibrary(options) : await search(undefined, options);
    if (refreshed) displayedRevision = revision;
  }

  // 表示中のタブだけ、一覧の変更番号を確認する。
  function scheduleLibraryPoll() {
    clearTimeout(libraryPollTimer);
    if (!document.hidden && (!requireToken || webToken)) libraryPollTimer = setTimeout(pollLibrary, libraryPollInterval);
  }

  async function pollLibrary() {
    if (document.hidden || libraryPolling || (requireToken && !webToken)) return;
    clearTimeout(libraryPollTimer);
    libraryPolling = true;
    try {
      const { revision } = await request("/api/library/revision", { signal: AbortSignal.timeout(10_000) });
      if (!Number.isSafeInteger(revision)) return;
      await Promise.allSettled([refreshOpenNote(revision), refreshVisibleResults(revision)]);
    } catch {
      // 接続が戻るまでは現在の表示と入力を保ち、次の確認で再試行する。
    } finally {
      libraryPolling = false;
      scheduleLibraryPoll();
    }
  }

  // 本文とラベルは別のパラメータとして、同じ保存要求で送る。
  async function saveDocument() {
    const draft = noteDraft;
    const item = activeDocument;
    if (!draft || draft.saving) return;
    const changes = { version: draft.note.version };
    if (documentLabelsChanged(draft)) {
      changes.labels = element("document-labels").value;
      changes.expectedLabels = draft.note.labels;
    }
    const content = editorContent(draft.format);
    if (documentBodyChanged(draft, content)) {
      changes.format = draft.format;
      changes.content = content;
      if (draft.format !== "text") changes.contentType = "source";
    }
    const hasAttachments = draft.pendingFiles.length > 0;
    const removesAttachments = draft.removedAttachments.size > 0;
    if (removesAttachments) {
      changes.removedAttachments = [...draft.removedAttachments].map(({ id, path }) => ({ id, path }));
    }
    if (changes.labels === undefined && changes.content === undefined && !hasAttachments && !removesAttachments) {
      closeSavedDocument();
      return;
    }
    draft.saving = true;
    updateEditorControls();
    let result;
    try {
      const json = JSON.stringify(changes);
      const form = hasAttachments ? new FormData() : null;
      if (form) {
        form.set("changes", json);
        await appendDraftFiles(form, draft.pendingFiles);
      }
      result = await request("/api/notes/" + item.id, {
        method: "PATCH",
        headers: form ? undefined : { "content-type": "application/json" },
        body: form ?? json,
      });
    } catch (error) {
      draft.saving = false;
      updateEditorControls();
      showStatus("document-status", error.message, true);
      return;
    }
    showRegistrationIndex(result);
    closeSavedDocument();
    await refreshAfterLocalDocumentChange(item.id);
    if (registrationIndex === result && indexing(result)) void monitorIndex(result, false);
  }

  // 本番の状態を読み直し、画面の開閉やスリープから進捗を復元する。
  function refreshImportJobs() {
    if (importRefreshing) return importRefreshing;
    const revision = importRevision;
    importRefreshing = (async () => {
      const { imports } = await importRequest("/api/imports");
      if (revision !== importRevision) return;
      const previous = importJobs.filter((job) => job.background);
      importJobs = imports;
      renderImportState();
      for (const job of imports) {
        const last = previous.find(({ id }) => id === job.id);
        if (job.background || !last) continue;
        const message = last.pausing && job.state === "queued"
          ? t("一時停止しました。履歴から再開できます。") : importProgress(job);
        showStatus("import-status", message, job.state === "failed");
        if (job.state === "failed" && element("import-dialog").open) window.alert(message);
        if (job.state === "complete") void refreshDocumentResults();
      }
    })().finally(() => {
      importRefreshing = undefined;
      clearTimeout(importPollTimer);
      if (!document.hidden) importPollTimer = setTimeout(pollImports, importJobs.some((job) => job.background) ? 3000 : 15000);
    });
    return importRefreshing;
  }

  // タブを閉じている間の取り込みはサーバーが担当する。
  function pollImports() {
    if (document.hidden || (requireToken && !webToken)) return;
    void refreshImportJobs().catch(() => {
      if (importJobs.some((job) => job.background)) {
        element("header-import-status").textContent = t("進捗を取得できません。接続を確認しています。");
      }
    });
  }

  // 再開ボタンの状態はReact側で処理中かどうかに合わせて切り替える。
  function renderImports() {
    renderImportHistory(element("import-jobs"), importJobs, importSources, zipSources, importProgress, importRunning,
      (job, source = null) => runImportJob(job, null, source));
  }

  // 取り込み中はファイル選択を止め、選択済みのときだけ取り込みを開始できる。
  function updateImportFile() {
    const file = element("import-file").files[0];
    const filename = element("import-file-name");
    if (filename.textContent !== (file?.name ?? "")) filename.textContent = file?.name ?? "";
    element("import-choose").disabled = importRunning;
    element("import-upload").disabled = importRunning || !file;
  }

  // 新規保存、重複、ゴミ箱をそれぞれ件数で表示する。
  function importProgress(job) {
    const trash = job.source === "google-keep" ? t("、ゴミ箱 {trashed}件", { trashed: numberFormat.format(job.trashed) }) : "";
    const count = t("新規 {imported}件、登録済み {duplicates}件", {
      imported: numberFormat.format(job.imported), duplicates: numberFormat.format(job.duplicates),
    }) + trash;
    if (job.state === "complete") return t("完了") + " · " + count;
    const error = translateError(locale, job.error);
    if (job.state === "uploading") return error ?? t("ファイルの受信を確認できます");
    if (job.state === "needs_source") return error;
    const processed = numberFormat.format(job.processed);
    const progress = job.total === null ? t("{processed}件処理済み", { processed })
      : t("{processed}/{total}件", { processed, total: numberFormat.format(job.total) });
    if (error) return [progress, error, t("履歴から再開できます。")].join(" · ");
    return [job.pausing && t("一時停止を待っています"), progress, count].filter(Boolean).join(" · ");
  }

  // 開始・確定・処理の応答を待つ時間に上限を設ける。
  async function importRequest(path, options) {
    try {
      return await request(path, { ...options, signal: AbortSignal.timeout(importTimeout) });
    } catch (error) {
      if (error.name === "TimeoutError") throw new Error(t("サーバーから応答がありません。取り込み履歴を確認してください。"));
      if (error.name === "TypeError") throw new Error(t("通信が切れました。取り込み履歴を確認してください。"));
      throw error;
    }
  }

  // 送信したバイト数を取得し、進まないパートは待機表示を終了する。
  function sendImportPart(path, part, report) {
    return new Promise((resolve, reject) => {
      const upload = new XMLHttpRequest();
      upload.open("PUT", apiPrefix + path);
      upload.responseType = "json";
      for (const [name, value] of apiHeaders()) upload.setRequestHeader(name, value);
      let timer;
      function waitForProgress() {
        clearTimeout(timer);
        timer = setTimeout(() => {
          reject(new Error(t("ファイルの送信が2分間進みませんでした。")));
          upload.abort();
        }, importTimeout);
      }
      upload.upload.addEventListener("progress", (event) => {
        report(event.loaded);
        waitForProgress();
      });
      upload.upload.addEventListener("load", waitForProgress);
      upload.addEventListener("loadend", () => clearTimeout(timer));
      upload.addEventListener("load", () => {
        try {
          if (upload.status === 413 && !upload.response) throw new Error(t("ファイルが大きすぎて送信できません。"));
          resolve(apiResult(upload.status, upload.response));
        } catch (error) {
          reject(error);
        }
      });
      upload.addEventListener("error", () => reject(new Error(t("送信が中断しました。取り込み履歴を確認してください。"))));
      waitForProgress();
      upload.send(part);
    });
  }

  // ZIPを展開せずR2でパートを結合し、受信が確定した履歴から取り込む。
  async function sendImportFile(file, report) {
    const { id, partSize } = await importRequest("/api/imports/uploads", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ fileName: file.name, size: file.size }),
    });
    const path = "/api/imports/" + id + "/upload";
    let parts;
    try {
      parts = await uploadFileParts(file, partSize, (number, part, offset) =>
        sendImportPart(path + "/" + number, part, (loaded) =>
          report(Math.min(100, Math.floor(100 * (offset + loaded) / file.size)))));
    } catch (error) {
      void importRequest(path, { method: "DELETE" }).catch(() => {});
      throw error;
    }
    report(100);
    return importRequest(path, {
      method: "POST", headers: { "content-type": "application/json", "x-import-background": "1" }, body: JSON.stringify({ parts }),
    });
  }

  // 画面とヘッダーにサーバーの状態を表示する。
  function renderImportState() {
    const active = importJobs.filter((job) => job.background);
    const job = active[0];
    importRunning = Boolean(job) || importSubmitting;
    element("header-import").hidden = !job;
    element("header-import-status").textContent = active.map((item) =>
      `${item.fileName}\n${importProgress(item)}`).join("\n");
    if (!job) toggleImportPopup(false);
    renderImports();
    updateImportFile();
    if (importSubmitting) return;
    element("import-progress").hidden = !job;
    element("import-pause").hidden = !job;
    if (!job) return;
    element("import-pause").disabled = job.pausing;
    const percent = job.total > 0 ? Math.min(100, Math.floor(100 * job.processed / job.total)) : null;
    const stage = job.pausing ? t("一時停止を待っています") : job.state === "queued" && !job.processed ? t("取り込み待ち")
      : job.source === "auto" ? t("形式を確認中") : t("{source}を取り込み中", { source: importSources[job.source] });
    displayImportProgress(stage, percent, importProgress(job));
    const age = Math.max(0, Math.floor((Date.now() - job.updatedAt) / 1000));
    element("import-elapsed").textContent = age >= 10 ? t("前回の進捗更新から {age}秒", { age: numberFormat.format(age) }) : "";
  }

  // 件数が確定するまではスピナーだけを表示する。
  function displayImportProgress(stage, percent, detail = "") {
    const heading = element("import-stage");
    if (heading.textContent !== stage) heading.textContent = stage;
    element("import-progress-detail").textContent = detail;
    element("import-progress-value").textContent = percent === null ? "" : `${percent}%`;
    const spinner = element("import-spinner");
    spinner.setAttribute("aria-valuetext", detail || stage);
    if (percent === null) spinner.removeAttribute("aria-valuenow");
    else spinner.setAttribute("aria-valuenow", String(percent));
  }

  // 送信完了後の取り込みはサーバーに任せ、履歴を表示する。
  async function runImportJob(job, file = null, source = null) {
    if (importRunning) return;
    importSubmitting = true;
    showStatus("import-status", "");
    renderImportState();
    try {
      if (file) {
        element("import-progress").hidden = false;
        element("import-elapsed").textContent = "";
        const report = (percent) => displayImportProgress(
          percent === 100 ? t("送信結果を確認中") : t("ファイルを送信中"), percent,
          t("送信が完了するまでこの画面を開いたままにしてください。"));
        report(0);
        job = await sendImportFile(file, report);
        element("import-file").value = "";
      } else {
        job = await importRequest("/api/imports/" + job.id + "/start", {
          method: "POST", headers: source ? { "x-import-format": source } : {},
        });
      }
      importRevision += 1;
      importJobs = [job, ...importJobs.filter(({ id }) => id !== job.id)];
      if (!job.background) showStatus("import-status", importProgress(job), job.state === "failed");
      if (job.state === "failed") window.alert(importProgress(job));
    } catch (error) {
      showStatus("import-status", error.message, true);
      window.alert(translateError(locale, error.message));
    } finally {
      importSubmitting = false;
      renderImportState();
      pollImports();
    }
  }

  // 一覧では状態を表示し、開いたときだけ添付とチェック項目を取得する。
  function importedDetails(match) {
    const details = document.createElement("details");
    details.className = "import-detail";
    const summary = document.createElement("summary");
    const info = match.keep ?? match.sourceNote;
    summary.textContent = match.keep
      ? ["Google Keep", info.isPinned && t("ピン留め"), info.isArchived && t("アーカイブ"), ...info.labels].filter(Boolean).join(" · ")
      : [importSources[info.source], ...(info.hierarchy ?? []), ...(info.tags ?? [])].join(" · ");
    const content = document.createElement("div");
    details.append(summary, content);
    details.addEventListener("toggle", async () => {
      if (!details.open || content.dataset.loaded) return;
      content.dataset.loaded = "true";
      try {
        const view = await request("/api/files/" + match.id);
        const note = view.keep ?? view.sourceNote;
        const dates = document.createElement("p");
        const format = (value) => new Date(value).toLocaleString(locale);
        const created = view.keep ? note.createdTimestampUsec / 1000 : note.createdAt;
        const updated = view.keep ? note.userEditedTimestampUsec / 1000 : note.updatedAt;
        dates.textContent = [created && t("作成 {date}", { date: format(created) }), updated && t("更新 {date}", { date: format(updated) })]
          .filter(Boolean).join("　");
        content.replaceChildren(dates);
        if (note.path) {
          const path = document.createElement("p");
          path.textContent = note.path;
          content.append(path);
        }
        if (note.textAvailable === false || note.warningCount || note.missingAttachments?.length) {
          const notice = document.createElement("p");
          notice.textContent = [
            note.textAvailable === false && t("検索用の文字を取得できませんでした。"),
            note.warningCount && t("セクションの読み取り時に{count}件の警告がありました。", { count: numberFormat.format(note.warningCount) }),
            note.missingAttachments?.length && t("元セクションから取得できない添付　{files}", { files: listFormat.format(note.missingAttachments) }),
          ].filter(Boolean).join(" ");
          content.append(notice);
        }
        for (const { text, isChecked } of note.checklist ?? []) {
          const item = document.createElement("p");
          item.textContent = (isChecked ? "☑ " : "☐ ") + text;
          content.append(item);
        }
        for (const attachment of note.attachments) {
          if (!attachment.downloadUrl) continue;
          const link = document.createElement("a");
          link.className = "download";
          link.textContent = attachment.fileName;
          setupDownload(link, attachment);
          content.append(link);
        }
        if (note.sourceFile?.downloadUrl) {
          const link = document.createElement("a");
          link.className = "download";
          link.textContent = t("OneNoteの元セクションをダウンロード");
          setupDownload(link, note.sourceFile);
          content.append(link);
        }
      } catch (error) {
        content.textContent = error.message;
        delete content.dataset.loaded;
      }
    });
    return details;
  }

  // 既存メモと同じ本文欄で、新規作成を始める。
  function openNewDocument(share, sourceAttachment) {
    closeDocumentMenu();
    newDocument = { mode: "text", saving: false, files: [], noteFile: undefined, share, sourceAttachment };
    activeDocument = null;
    activeDocumentDetails = null;
    registrationIndex = null;
    filePreview?.dispose();
    filePreview = null;
    const format = Object.hasOwn(NOTE_MIME_TYPES, share?.format) ? share.format : "text";
    noteDraft = {
      note: { labels: [], attachments: sourceAttachment ? [sourceAttachment] : [] },
      format, pendingFiles: [], removedAttachments: new Set(),
    };
    richEditor.close();
    const title = element("document-title");
    title.textContent = sourceAttachment ? t("メモを追加") : share ? t("メモを保存") : t("新規登録");
    title.classList.toggle("visually-hidden", !share && !sourceAttachment);
    const body = element("document-body");
    body.classList.remove("document-media-file");
    body.textContent = format === "text" ? share?.text ?? "" : "";
    if (format !== "text") richEditor.load(format, share?.text ?? "");
    documentDialog.style.removeProperty("--document-media-ratio");
    for (const id of ["document-labels", "file", "image-files", "image-folder"]) element(id).value = "";
    element("document-labels").value = share?.labels ?? "";
    element("document-shared-source").hidden = !share?.summary;
    element("document-shared-source-label").textContent = share?.sourceLabel ?? "";
    element("document-shared-source-value").textContent = share?.summary ?? "";
    documentDialog.toggleAttribute("data-shared-note", Boolean(share));
    element("note-images").open = false;
    showStatus("document-index-status", "");
    setMode("text");
    documentDialog.showModal();
    if (format === "text") body.focus();
    else richEditor.focus();
  }

  // 共有元の内容を読み、通常の編集モーダルに本文とラベルの入力欄を開く。
  async function openIncomingShare() {
    if (location.pathname !== shareComposerPath) return;
    let pending;
    try { pending = JSON.parse(sessionStorage.getItem(shareComposerResumeKey)); } catch {}
    const ticket = location.hash.slice(1) || pending?.ticket;
    if (!/^[a-f0-9]{32}$/.test(ticket ?? "")) {
      showStatus("library-status", t("共有メニューから開き直してください。"), true);
      return;
    }
    history.replaceState(null, "", "#" + ticket);
    try {
      const result = await requestIncomingShare("read", { ticket });
      if (result.url) return history.replaceState(null, "", "/");
      const { text, labels, format, attachmentIds } = pending?.ticket === ticket ? pending : {};
      if (!Array.isArray(result.attachments)) throw new Error(t("共有された添付情報を読み込めませんでした。開き直してください。"));
      const attachments = attachmentIds
        ? result.attachments.filter(({ id }) => attachmentIds.includes(id))
        : result.attachments;
      const sourceLabel = /^https?:\/\//i.test(result.shared) ? t("共有したURL") : t("共有した文章");
      openNewDocument({ ticket, text, labels, format, sourceLabel, summary: result.shared, attachments });
      try { sessionStorage.removeItem(shareComposerResumeKey); } catch {}
    } catch (error) {
      showStatus("library-status", error.message, true);
    }
  }

  // Windows・Androidから共有されたファイルを端末に保持したまま、既存のメモ編集画面へ渡す。
  function openBrowserShare(receipt, pending, clearLocation) {
    const fileIndexes = new Map(receipt.files.map((file, index) => [file, index]));
    const attachments = receipt.files.filter((_, index) => pending?.indexes?.includes(index) ?? true);
    const sourceLabel = /^https?:\/\//i.test(receipt.text) ? t("共有したURL") : t("共有した文章");
    openNewDocument({
      receiptId: receipt.id, attachments, fileIndexes, clearLocation,
      sourceLabel, summary: receipt.text, text: pending?.text, labels: pending?.labels, format: pending?.format,
    });
  }

  // 認証が切れた場合は入力を同じタブに退避し、共有ページのログイン案内へ戻す。
  async function requestIncomingShare(action, fields) {
    const response = await fetch(shareComposerPath, {
      method: "POST", mode: "same-origin", cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, ...fields }),
    });
    if (response.status === 401) {
      try {
        const key = shareComposerResumeKey;
        const pending = JSON.parse(sessionStorage.getItem(key));
        if (action === "save" || pending?.ticket !== fields.ticket) sessionStorage.setItem(key, JSON.stringify(fields));
        location.reload();
      } catch {}
    }
    return apiResult(response.status, await response.json().catch(() => null));
  }

  // 新規作成の間だけ、タブに応じて本文欄とファイル欄を切り替える。
  function setMode(next) {
    if (!newDocument || newDocument.saving) return;
    newDocument.mode = next;
    const text = next === "text";
    element("text-mode").setAttribute("aria-pressed", String(text));
    element("file-mode").setAttribute("aria-pressed", String(!text));
    updateEditorControls();
    showStatus("document-status", "");
  }

  // アップロードされたMarkdownとHTMLもメモとして登録する。
  function fileNoteFormat(file) {
    if (!file?.size || file.size > 1024 ** 2) return null;
    if (/\.(md|markdown)$/i.test(file?.name ?? "")) return "markdown";
    if (/\.html?$/i.test(file?.name ?? "")) return "html";
    return null;
  }

  // 期限切れの場合でも原本の参照リンクを更新できるようにする。
  function setupDownload(link, result, statusId = link.id === "document-download" ? "document-menu-status" : "document-status") {
    link.href = result.downloadUrl;
    link.download = result.downloadFileName ?? result.fileName;
    link.onclick = async (event) => {
      if (Date.parse(result.expiresAt) > Date.now()) return;
      event.preventDefault();
      try {
        const fresh = await request("/api/files/" + result.id);
        setupDownload(link, fresh, statusId);
        window.location.assign(fresh.downloadUrl);
      } catch (error) {
        showStatus(statusId, error.message, true);
      }
    };
  }

  // 新規登録後に再確認が必要な場合だけ、メニューに操作を出す。
  function canRetryIndex(id) {
    return registrationIndex?.id === id && (registrationIndex.checkAgain
      || ["failed", "not_indexed"].includes(registrationIndex.searchStatus)
      || retryable.has(registrationIndex.indexStatus) || retryable.has(registrationIndex.semanticStatus));
  }

  // 索引化の進行とエラーは、共通の編集画面に表示する。
  function showRegistrationIndex(value) {
    registrationIndex = value;
    const failed = [value.indexStatus, value.semanticStatus].find((status) => retryable.has(status));
    const error = value.searchStatus === "failed" || Boolean(failed);
    const message = translateError(locale, value.searchError) ?? (indexing(value) ? t("保存済み・検索準備中です。")
      : value.searchStatus === "not_indexed" ? t("未索引の資料または添付があります。")
      : failed ? stateLabels[failed]
      : value.searchStatus === "limited" ? t("文字で検索できます。内容の類似検索は利用できません。") : "");
    showStatus("library-index-status", message, error);
    if (activeDocument?.id === value.id) {
      const documentMessage = message === "" && value.searchError == null && value.searchStatus === "ready"
        ? t("検索可能です。") : message;
      showStatus("document-index-status", documentMessage, error);
    }
    const retry = element("retry");
    retry.title = value.checkAgain ? t("索引化を再確認") : t("索引化を再試行");
    retry.setAttribute("aria-label", retry.title);
    if (activeDocument?.id === value.id) retry.hidden = !canRetryIndex(value.id);
    if (attachmentDetail?.item.id === value.id && attachmentDialog.open) {
      attachmentDetail.index = value;
      showStatus("attachment-detail-index-status", message, error);
      attachmentRetry.title = retry.title;
      attachmentRetry.setAttribute("aria-label", retry.title);
      attachmentRetry.hidden = !canRetryIndex(value.id);
    }
  }

  // 表示用の要素からDOMを作り、原本のHTMLや外部画像をページに読み込まない。
  function localOriginalUrl(url) {
    const signed = new URL(url);
    return signed.pathname + signed.search;
  }

  // 画面に入るまでに期限が切れた動画リンクを更新する。
  async function videoThumbnailUrl(file, signal) {
    const original = Date.parse(file.expiresAt) > Date.now() + 20_000 ? file
      : await request("/api/files/" + file.id, { signal });
    const url = new URL(original.downloadUrl);
    url.searchParams.set("preview", "1");
    return localOriginalUrl(url);
  }

  // 一覧・検索結果のカードで、本文プレビューだけを取得する。
  function loadLibraryNotePreview(id, signal) {
    return request("/api/notes/" + id + "/preview", { signal });
  }

  function noteNodes(container, nodes, attachments) {
    for (const node of nodes) {
      if (typeof node === "string") {
        container.append(document.createTextNode(node));
      } else if (node.path) {
        const file = attachments.get(node.path);
        if (!file) continue;
        const image = document.createElement("img");
        image.src = localOriginalUrl(file.downloadUrl);
        image.alt = node.alt;
        image.dataset.notePath = node.path;
        container.append(image);
      } else {
        const child = document.createElement(node.tag);
        noteNodes(child, node.children, attachments);
        container.append(child);
      }
    }
  }

  // 編集画面を最前面に移し、別のメモへ切り替える場合は未保存の変更を確認する。
  function openParentNote(item, trigger) {
    if (documentDialog.open) {
      documentDialog.close();
      documentDialog.showModal();
      if (activeDocument?.id === item.id) return;
    }
    requestDocumentExit(() => openDocument(item, trigger));
  }

  // 参照元が複数あるときは、タイトルと更新日で選べるようにする。
  function showParentNotes(parents, trigger) {
    if (parents.length === 1) return openParentNote(parents[0], trigger);
    if (!parents.length) return;
    const picker = element("parent-notes-dialog");
    element("parent-notes-list").replaceChildren(...parents.map((note) => {
      const row = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      const date = note.updatedAt ? " · " + dateFormat.format(note.updatedAt) : "";
      button.textContent = (note.name || note.fileName) + date;
      button.addEventListener("click", () => {
        picker.close();
        openParentNote(note, trigger);
      });
      row.append(button);
      return row;
    }));
    if (!picker.open) picker.showModal();
  }

  // 候補は添付画面のフッターから開き、画面内で選択する。
  function setAttachmentParentsVisible(visible) {
    attachmentParents.hidden = !visible;
    attachmentParent.setAttribute("aria-expanded", String(visible));
  }

  // 添付の読み込み時とメモの保存後に、参照元ボタンを更新する。
  function updateAttachmentParents(parents) {
    attachmentParent.hidden = !parents?.length;
    attachmentParent.setAttribute("aria-haspopup", parents?.length === 1 ? "dialog" : "false");
  }

  attachmentAddNote.addEventListener("click", () => {
    if (attachmentAddNote.hidden || !attachmentDetail?.file) return;
    const sourceAttachment = attachmentDetail.file;
    setAttachmentParentsVisible(false);
    attachmentDialog.close();
    openNewDocument(undefined, sourceAttachment);
  });

  attachmentParent.addEventListener("click", () => {
    const parents = attachmentDetail?.file?.parentNotes ?? [];
    if (parents.length === 1) return openParentNote(parents[0], attachmentParent);
    if (!parents.length) return;
    if (!attachmentParents.hidden) return setAttachmentParentsVisible(false);
    attachmentParents.replaceChildren(...parents.map((note) => {
      const row = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      const date = note.updatedAt ? " · " + dateFormat.format(note.updatedAt) : "";
      button.textContent = (note.name || note.fileName) + date;
      button.addEventListener("click", () => {
        setAttachmentParentsVisible(false);
        attachmentParent.focus();
        openParentNote(note, attachmentParent);
      });
      row.append(button);
      return row;
    }));
    setAttachmentParentsVisible(true);
    attachmentParents.querySelector("button").focus();
  });
  attachmentDetailLabels.addEventListener("input", () => {
    if (!attachmentDetail || attachmentDetailLabels.disabled) return;
    attachmentDetailSave.disabled = attachmentDetailLabels.value === attachmentDetail.initialLabels;
  });
  attachmentDetailSave.addEventListener("click", saveAttachmentLabels);
  const attachmentCloseConfirmation = element("attachment-detail-close-confirmation");
  const attachmentKeepEditing = element("attachment-detail-keep-editing");

  // 保存していないタグがあれば、ファイル詳細を閉じる前に確認する。
  function requestAttachmentExit() {
    if (attachmentDetailLabels.disabled || attachmentCloseConfirmation.open) return;
    if (attachmentDetailLabelField.hidden || attachmentDetailLabels.value === attachmentDetail?.initialLabels) {
      attachmentDialog.close();
      return;
    }
    attachmentCloseConfirmation.showModal();
    attachmentKeepEditing.focus();
  }

  // 確認を取り消したら入力内容を保ち、タグ欄にフォーカスを戻す。
  function returnToAttachmentLabels() {
    attachmentCloseConfirmation.close();
    attachmentDetailLabels.focus({ preventScroll: true });
  }

  element("attachment-detail-close").addEventListener("click", requestAttachmentExit);
  attachmentKeepEditing.addEventListener("click", returnToAttachmentLabels);
  element("attachment-detail-discard").addEventListener("click", () => {
    attachmentCloseConfirmation.close();
    attachmentDialog.close();
  });
  attachmentCloseConfirmation.addEventListener("cancel", (event) => {
    event.preventDefault();
    event.stopPropagation();
    returnToAttachmentLabels();
  });
  attachmentDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    if (attachmentParents.hidden) return requestAttachmentExit();
    setAttachmentParentsVisible(false);
    attachmentParent.focus();
  });
  attachmentDialog.addEventListener("close", () => {
    if (attachmentDialog.open) return;
    attachmentCloseConfirmation.close();
    attachmentDetail?.preview?.dispose();
    attachmentDetail = null;
    attachmentParents.replaceChildren();
    setAttachmentParentsVisible(false);
  });

  // ファイル選択とフォルダー選択を相対パス付きのフォームにまとめる。
  function noteForm(format, content, name, editor, includeFields = true) {
    const form = new FormData();
    form.set("format", format);
    form.set("body", typeof content === "string" ? new Blob([content]) : content, name);
    if (editor) form.set("editor", format === "text" ? "1" : "source");
    if (!includeFields) return form;
    form.set("labels", element("document-labels").value);
    for (const file of element("image-files").files) form.append("image:" + file.name, file);
    for (const file of element("image-folder").files) {
      if (!/\.(png|jpe?g|webp)$/i.test(file.name)) continue;
      const path = file.webkitRelativePath.split("/").slice(1).join("/");
      form.append("image:" + path, file);
    }
    return form;
  }

  // 画面の上限表示も起動時に指定された十進MBに合わせる。
  function uploadLimitMessage() {
    return t("1ファイルの上限は{limit} MBです。", { limit: numberFormat.format(uploadLimit / 1_000_000) });
  }

  // 添付とインポートで同じ分割順序を使う。
  async function uploadFileParts(file, partSize, send) {
    if (!Number.isSafeInteger(partSize) || partSize <= 0) throw new Error(t("分割送信の情報を取得できませんでした。"));
    const parts = [];
    for (let start = 0, part = 1; start < file.size; start += partSize, part += 1) {
      parts.push(await send(part, file.slice(start, start + partSize), start));
    }
    return parts;
  }

  // 添付の送信結果を確定するまでは一覧に出さない。
  async function uploadFile(file, attachment) {
    const { id, partSize } = await request("/api/uploads", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fileName: file.name, mimeType: file.type, size: file.size, attachment }),
    });
    const path = "/api/uploads/" + id;
    try {
      const parts = await uploadFileParts(file, partSize,
        (part, body) => request(path + "/" + part, { method: "PUT", body }));
      return await request(path, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ parts }),
      });
    } catch (error) {
      await request(path, { method: "DELETE" }).catch(() => {});
      throw error;
    }
  }

  // 分割した添付は原本IDだけ送り、メモの保存を再試行するときは同じ原本を使う。
  async function appendDraftFiles(form, files) {
    const inline = files.every((file) => file.size && !uploadedDraftFiles.has(file))
      && files.reduce((total, file) => total + file.size, 0) <= inlineUploadBytes;
    for (const file of files) {
      if (inline) {
        form.append("attachment", file);
      } else {
        let id = uploadedDraftFiles.get(file);
        if (!id) {
          ({ id } = await uploadFile(file, true));
          uploadedDraftFiles.set(file, id);
        }
        form.append("uploadedAttachment", id);
      }
    }
  }

  // 確定した分割アップロードを引き継ぎ、共有内容を一件のメモとして保存する。
  function saveBrowserShare(share, content, format) {
    if (share.attachments.length > 12) throw new Error(t("添付は一度に12件まで追加できます。"));
    if (share.attachments.some((file) => file.size > uploadLimit)) throw new Error(uploadLimitMessage());
    return finishReceivedShare(share.receiptId, async (receipt) => {
      const uploadedIds = { ...receipt.uploadedIds };
      for (const file of share.attachments) {
        const id = uploadedIds[share.fileIndexes.get(file)];
        if (id) uploadedDraftFiles.set(file, id);
      }
      const body = composeSharedNoteBody(content, share.summary, format);
      if (!body && !share.attachments.length) throw new Error(t("本文を入力してください。"));
      const attachmentText = t("添付ファイル");
      const form = noteForm(format, body || (format === "html" ? "<p>" + attachmentText + "</p>" : attachmentText), NOTE_FILE_NAMES[format], true);
      await appendDraftFiles(form, share.attachments);
      let changed = false;
      for (const file of share.attachments) {
        const index = share.fileIndexes.get(file);
        const id = uploadedDraftFiles.get(file);
        if (id && uploadedIds[index] !== id) {
          uploadedIds[index] = id;
          changed = true;
        }
      }
      if (changed) await rememberShareUploads(receipt, uploadedIds);
      return request("/api/notes", { method: "POST", body: form });
    });
  }

  // 部分一致と意味検索のいずれかの索引が処理中かを判定する。
  function indexing(value) {
    return value.searchStatus === "indexing" || waiting.has(value.indexStatus) || waiting.has(value.semanticStatus);
  }

  // 登録画面を閉じたあとも索引化を確認し、終了したら表示中の結果を更新する。
  async function monitorIndex(value, refreshWhenReady = true) {
    try {
      for (let attempt = 0; attempt < 24 && indexing(value); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        if (registrationIndex !== value) return;
        const status = await request("/api/files/" + value.id + "/index");
        if (registrationIndex !== value) return;
        value = { ...value, ...status };
        showRegistrationIndex(value);
      }
      if (indexing(value)) showRegistrationIndex({ ...value, checkAgain: true });
      else if (refreshWhenReady) await refreshDocumentResults();
    } catch (error) {
      if (registrationIndex === value) {
        showRegistrationIndex({ ...value, checkAgain: true });
        if (documentDialog.open && activeDocument?.id === value.id) showStatus("document-index-status", error.message, true);
        if (attachmentDialog.open && attachmentDetail?.item.id === value.id) showStatus("attachment-detail-index-status", error.message, true);
      }
    }
  }

  // 従来と同じ形式判定で、ファイルを単独の資料またはメモとして登録する。
  async function registerFile(file, includeFields) {
    const format = fileNoteFormat(file);
    let utf8 = false;
    if (format) {
      const bytes = await file.arrayBuffer();
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        utf8 = true;
      } catch {
        // UTF-8でない原本は通常のファイルとして扱う。
      }
    }
    if (utf8) {
      const form = noteForm(format, file, file.name, false, includeFields);
      if (includeFields) await appendDraftFiles(form, noteDraft.pendingFiles);
      return request("/api/notes", { method: "POST", body: form });
    }
    if (includeFields && (noteDraft.pendingFiles.length
        || ["image-files", "image-folder"].some((id) => element(id).files.length))) {
      throw new Error(t("選んだ添付を保存するには、メモのタブで本文と一緒に保存してください。"));
    }
    return uploadFile(file, false);
  }

  // 確認されたファイルを個別に保存し、成否が混ざった場合も登録結果を残す。
  async function registerDroppedLibraryFiles() {
    if (libraryDropRunning || !libraryDropConfirm.open || !libraryDropFiles.length) return;
    const files = libraryDropFiles;
    libraryDropRunning = true;
    libraryDropConfirm.close();
    showStatus("library-drop-status", t("ファイルを登録しています…"));
    let saved = 0;
    let lastSaved;
    let pendingIndex;
    const errors = [];
    try {
      for (const file of files) {
        try {
          if (file.size > uploadLimit) throw new Error(uploadLimitMessage());
          lastSaved = await registerFile(file, false);
          saved += 1;
          if (indexing(lastSaved)) pendingIndex = lastSaved;
        } catch (error) {
          errors.push(t("{name} の保存に失敗しました。", { name: file.name }) + " " + error.message);
          if (error.status === 401 || error.status === 403) {
            if (saved + errors.length < files.length) errors.push(t("認証エラーのため、残りのファイルの登録を停止しました。"));
            break;
          }
        }
      }
      if (lastSaved) {
        const index = pendingIndex ?? lastSaved;
        showRegistrationIndex(index);
        await refreshDocumentResults();
        if (registrationIndex === index && indexing(index)) void monitorIndex(index);
      }
    } finally {
      libraryDropRunning = false;
      const summary = saved ? [t("ファイルを{count}件登録しました。", { count: numberFormat.format(saved) })] : [];
      showStatus("library-drop-status", [...summary, ...errors].join("\n"), errors.length > 0);
    }
  }

  // 個別に確定したファイルだけを候補から除き、途中で失敗しても残りを再試行できるようにする。
  async function registerFiles(draft) {
    if (!draft.files.length) {
      showStatus("document-status", t("ファイルを選択してください。"), true);
      return;
    }
    if (!draft.noteFile && noteDraft.pendingFiles.length) {
      showStatus("document-status", t("選んだ添付を保存するには、メモのタブで本文と一緒に保存してください。"), true);
      return;
    }
    draft.saving = true;
    updateEditorControls();
    showStatus("document-status", t("保存しています…"));
    let result;
    let pendingIndex;
    for (const file of [...draft.files]) {
      const includeFields = draft.noteFile === file;
      try {
        result = await registerFile(file, includeFields);
      } catch (error) {
        draft.saving = false;
        updateEditorControls();
        showStatus("document-status", t("{name} の保存に失敗しました。", { name: file.name }) + " " + error.message, true);
        break;
      }
      if (indexing(result)) pendingIndex = result;
      draft.files.shift();
      if (includeFields) {
        draft.noteFile = undefined;
        noteDraft.pendingFiles = [];
        for (const id of ["image-files", "image-folder"]) element(id).value = "";
      }
      updateEditorControls();
    }
    if (!draft.files.length) closeSavedDocument();
    if (!result) return;
    const index = pendingIndex ?? result;
    showRegistrationIndex(index);
    await refreshDocumentResults();
    if (registrationIndex === index && indexing(index)) void monitorIndex(index);
  }

  // 共通の保存操作から、メモの新規作成とファイル登録を振り分ける。
  async function registerDocument() {
    const draft = newDocument;
    if (!draft || draft.saving) return;
    if (draft.mode === "file") return registerFiles(draft);
    const { format } = noteDraft;
    const content = editorContent(format);
    if (!draft.share && !content.trim()) {
      showStatus("document-status", t("本文を入力してください。"), true);
      return;
    }
    draft.saving = true;
    updateEditorControls();
    showStatus("document-status", t("保存しています…"));
    let result;
    try {
      if (draft.share?.receiptId) {
        result = await saveBrowserShare(draft.share, content, format);
        draft.share.clearLocation();
      } else if (draft.share) {
        await requestIncomingShare("save", {
          ticket: draft.share.ticket, text: content, format, labels: element("document-labels").value,
          attachmentIds: draft.share.attachments.map(({ id }) => id),
        });
        history.replaceState(null, "", "/");
        closeSavedDocument();
        await refreshAfterLocalDocumentChange();
        return;
      } else {
        const form = noteForm(format, content, NOTE_FILE_NAMES[format], true);
        if (draft.sourceAttachment) form.set("existingAttachment", draft.sourceAttachment.id);
        await appendDraftFiles(form, noteDraft.pendingFiles);
        result = await request("/api/notes", { method: "POST", body: form });
      }
    } catch (error) {
      if (error.status === 401 && apiPrefix && draft.share?.receiptId) {
        try {
          const share = draft.share;
          sessionStorage.setItem(webShareResumeKey, JSON.stringify({
            id: share.receiptId, text: content, format, labels: element("document-labels").value,
            indexes: share.attachments.map((file) => share.fileIndexes.get(file)),
          }));
          location.reload();
          return;
        } catch {}
      }
      draft.saving = false;
      updateEditorControls();
      showStatus("document-status", error.message, true);
      return;
    }
    showRegistrationIndex(result);
    closeSavedDocument();
    await refreshAfterLocalDocumentChange();
    if (registrationIndex === result && indexing(result)) void monitorIndex(result, false);
  }

  // 検索結果を類似度または一覧と同じ項目で並べ替える。
  function renderSearchMatches(immediate = false) {
    const sort = element("library-sort").value;
    const direction = element("library-direction").value === "asc" ? 1 : -1;
    const searchValue = {
      similarity: (item) => item.matchSimilarity,
      updated: (item) => item.updatedAt,
      created: (item) => item.createdAt,
      name: (item) => item.name,
      label: (item) => [...item.labels].sort(textOrder.compare)[0],
      type: (item) => item.mimeType,
      size: (item) => item.size,
    }[sort];
    const ordered = [...searchMatches].sort((a, b) => {
      const first = searchValue(a);
      const second = searchValue(b);
      if (first == null || second == null) return Number(first == null) - Number(second == null);
      const difference = typeof first === "number" ? first - second : textOrder.compare(first, second);
      return difference * direction || a.id.localeCompare(b.id);
    });
    renderCards(element("results"), ordered, immediate);
  }

  // 検索は上部バーから実行し、結果のカードから資料を開けるようにする。
  async function search(event, { background = false, refresh = background, changedId } = {}) {
    event?.preventDefault();
    const params = refresh ? searchParameters : {
      query: element("query").value.trim(), mode: semanticEnabled ? element("search-mode").value : "text",
      includeLibrary: true, includeMatchDetails: true,
    };
    const button = element("search-button");
    if (button.disabled || !params) return false;
    if (!params.query) {
      openLibrary(libraryView.trash, libraryView.label, libraryView.includeDescendants);
      return false;
    }
    const sequence = ++searchSequence;
    if (!background) button.disabled = true;
    if (!refresh) {
      if (element("library-search").hidden) {
        librarySort = { sort: element("library-sort").value, direction: element("library-direction").value };
      }
      element("sort-similarity").hidden = params.mode === "text";
      element("library-sort").value = params.mode === "text" ? "updated" : "similarity";
      element("library-direction").value = "desc";
      displayedRevision = undefined;
      searchParameters = params;
      searchMatches = [];
      renderSearchMatches();
      element("library-browser").hidden = true;
      element("library-search").hidden = false;
      element("board-compose").hidden = true;
      element("library-back").hidden = false;
      element("search-modes").hidden = !semanticEnabled;
      element("library-title").textContent = t("検索結果");
      element("search-status").classList.remove("visually-hidden");
      showStatus("search-status", t("検索しています…"));
    }
    try {
      await ensureLibrary();
      if (sequence !== searchSequence) return false;
      const { results: matches, semanticUnavailable } = await request("/api/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params),
        ...(background ? { signal: AbortSignal.timeout(15_000) } : {}),
      });
      if (sequence !== searchSequence || (background && !canRefreshResults())) return false;
      const message = matches.length ? t("{count}件見つかりました。", { count: numberFormat.format(matches.length) }) : t("一致する資料がありません。");
      searchMatches = matches.map((match) => {
        const item = {
          name: match.sourceNote?.title || match.keep?.title || match.fileName,
          labels: [],
          manageable: 0,
          ...match,
        };
        // メモカードには一覧と同じ冒頭を渡し、書式付きプレビューを読み込む。
        return isNoteItem(item) ? { ...item, excerpt: item.cardExcerpt, location: undefined } : item;
      });
      const list = element("results");
      const scroll = refresh ? captureResultsScroll(list, searchMatches, changedId) : undefined;
      showStatus("search-status", semanticUnavailable ? message + " " + t("意味検索は利用できず、部分一致のみの結果です。") : message,
        semanticUnavailable);
      element("search-status").classList.toggle("visually-hidden", matches.length > 0 && !semanticUnavailable);
      renderSearchMatches(refresh);
      if (scroll) restoreResultsScroll(list, scroll);
      return true;
    } catch (error) {
      if (!background && sequence === searchSequence) {
        element("search-status").classList.remove("visually-hidden");
        showStatus("search-status", error.message, true);
      }
      return false;
    } finally {
      if (!background && sequence === searchSequence) button.disabled = false;
    }
  }

  function refreshSortedView() {
    if (element("library-search").hidden) refreshLibrary();
    else renderSearchMatches();
  }

  element("open-register").addEventListener("click", () => openNewDocument());
  const settingsMenu = element("settings-dropdown");
  const importDialog = element("import-dialog");
  element("open-import").addEventListener("click", () => {
    settingsMenu.open = false;
    importDialog.showModal();
    importDialog.scrollTop = 0;
    element(importRunning ? "close-import" : "import-choose").focus();
    refreshImportJobs().catch((error) => showStatus("import-status", error.message, true));
  });
  const importCloseConfirm = element("import-close-confirm");
  const importCloseButton = element("close-import");
  // ボタン・モーダル外・Escを同じ確認へ通す。
  function confirmImportClose(event) {
    if (!importSubmitting && !importJobs.some((job) => job.background)) return;
    event.preventDefault();
    if (importSubmitting) {
      showStatus("import-status", t("送信が完了するまでこの画面を開いたままにしてください。"));
    } else if (!importCloseConfirm.open) {
      importCloseConfirm.returnValue = "";
      importCloseConfirm.showModal();
    }
  }
  importCloseButton.form.addEventListener("submit", confirmImportClose);
  importDialog.addEventListener("cancel", confirmImportClose);
  importCloseConfirm.addEventListener("close", () => {
    if (importCloseConfirm.returnValue === "close") importDialog.close();
  });

  // ホバー、タップとキーボードからヘッダーの進捗を開く。
  const headerImport = element("header-import");
  const headerImportButton = element("header-import-button");
  function toggleImportPopup(open) {
    element("header-import-status").hidden = !open;
    headerImportButton.setAttribute("aria-expanded", String(open));
  }
  headerImport.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse") toggleImportPopup(true);
  });
  headerImport.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse") toggleImportPopup(false);
  });
  headerImportButton.addEventListener("click", (event) => {
    const open = headerImportButton.getAttribute("aria-expanded") === "true";
    toggleImportPopup(event.pointerType === "mouse" || !open);
  });
  headerImportButton.addEventListener("keydown", (event) => {
    if (event.key === "Escape") toggleImportPopup(false);
  });
  document.addEventListener("click", (event) => {
    if (!headerImport.contains(event.target)) toggleImportPopup(false);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clearTimeout(importPollTimer);
      clearTimeout(libraryPollTimer);
    } else {
      pollImports();
      void pollLibrary();
    }
  });
  window.addEventListener("online", pollImports);
  window.addEventListener("online", pollLibrary);
  document.addEventListener("close", (event) => {
    if (event.target instanceof HTMLDialogElement && !document.querySelector("dialog[open]")) void pollLibrary();
  }, true);
  // 閉じる操作では一覧に戻り、歯車にフォーカスを戻す。
  importDialog.addEventListener("close", () => element("open-settings").focus());
  element("library-all").addEventListener("click", () => openLibrary());
  element("library-trash").addEventListener("click", () => openLibrary(true));
  element("library-back").addEventListener("click", () =>
    openLibrary(libraryView.trash, libraryView.label, libraryView.includeDescendants));
  element("library-sort").addEventListener("change", refreshSortedView);
  element("library-direction").addEventListener("change", refreshSortedView);
  element("search-mode").addEventListener("change", () => search());
  // ツールバーのメニューは外側のクリックまたはEscapeで閉じる。
  for (const menu of [element("sort-menu"), settingsMenu]) {
    document.addEventListener("click", (event) => {
      if (menu.open && !menu.contains(event.target) && !event.target.closest?.("dialog")) menu.open = false;
    });
    menu.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && menu.open) {
        menu.open = false;
        menu.querySelector("summary").focus();
      }
    });
  }
  element("library-more").addEventListener("click", () => refreshLibrary({ append: true }));
  element("library-cards").addEventListener("click", () => setLibraryLayout("cards"));
  element("library-list").addEventListener("click", () => setLibraryLayout("list"));
  const documentInformation = element("document-information-dialog");
  let informationView;
  // 一覧メニューと編集画面のアイコンから、同じ資料情報を開く。
  function openDocumentInformation(view) {
    informationView = view;
    closeDocumentMenu();
    renderDocumentInformation(view.item);
    const source = element("document-information-source");
    source.replaceChildren();
    const generated = element("document-generated-text");
    generated.hidden = true;
    const generatedContent = generated.querySelector(".document-generated-content");
    generatedContent.replaceChildren();
    showStatus("document-information-status", "");
    documentInformation.showModal();
    if (view.item.id) {
      request("/api/files/" + view.item.id + "?information=1").then(({ generatedText }) => {
        if (informationView !== view || !documentInformation.open || !generatedText) return;
        generatedContent.innerHTML = projectRichNote(generatedText, "markdown").html;
        generated.hidden = false;
      }, (error) => {
        if (informationView === view && documentInformation.open) showStatus("document-information-status", error.message, true);
      });
    }
    view.details?.then((metadata) => {
      if (informationView !== view || !documentInformation.open) return;
      if (metadata.keep || metadata.sourceNote) source.append(importedDetails(metadata));
    }, (error) => {
      if (informationView === view && documentInformation.open) showStatus("document-information-status", error.message, true);
    });
  }
  element("document-information").addEventListener("click", () => {
    if (documentMenuView?.item) openDocumentInformation(documentMenuView);
  });
  noteParent.addEventListener("click", () => showParentNotes(activeDocumentDetails?.parentNotes ?? [], noteParent));
  attachmentInformation.addEventListener("click", () => {
    if (!attachmentDetail?.file) return;
    const { item, file } = attachmentDetail;
    openDocumentInformation({ item, trigger: attachmentInformation, details: Promise.resolve(file) });
  });
  attachmentTrash.addEventListener("click", () => {
    if (attachmentDetail?.file) void changeDocumentTrash(attachmentDetail);
  });
  noteInformation.addEventListener("click", () => {
    if (newDocument?.mode === "text" && noteDraft) {
      const file = createDraftNoteFile();
      openDocumentInformation({ item: { fileName: file.name, mimeType: file.type, size: file.size }, trigger: noteInformation });
    } else if (activeDocument && activeDocumentDetails) {
      openDocumentInformation({ item: activeDocument, trigger: noteInformation, details: Promise.resolve(activeDocumentDetails) });
    }
  });
  menuCopyLink.addEventListener("click", async () => {
    const view = documentMenuView;
    if (!view || menuCopyLink.hidden) return;
    const copied = await copyText(documentLink(location.origin, view.item.id), menuCopyLink);
    if (documentMenuView !== view || !documentMenu.matches(":popover-open")) return;
    showStatus("document-menu-status", copied ? t("リンクをコピーしました。") : t("リンクをコピーできませんでした。"), !copied);
    positionDocumentMenu();
  });
  noteCopyLink.addEventListener("click", async () => {
    const opening = documentOpening;
    if (noteCopyLink.hidden || !activeDocument) return;
    const copied = await copyText(documentLink(location.origin, activeDocument.id), noteCopyLink);
    if (documentOpening !== opening || !documentDialog.open) return;
    showStatus("document-status", copied ? t("リンクをコピーしました。") : t("リンクをコピーできませんでした。"), !copied);
  });
  noteCopyContent.addEventListener("click", async () => {
    const draft = noteDraft;
    if (!draft || noteCopyContent.hidden || noteCopyContent.disabled) return;
    const text = editorContent(draft.format);
    const html = draft.format === "text" ? undefined : projectRichNote(text, draft.format).html;
    const copied = await copyText(text, noteCopyContent, html);
    if (noteDraft !== draft || !documentDialog.open) return;
    showStatus("document-status", copied ? t("本文をコピーしました。") : t("本文をコピーできませんでした。"), !copied);
  });
  notePin.addEventListener("click", async () => {
    const draft = noteDraft;
    if (!draft || draft.pinning || notePin.hidden || notePin.disabled) return;
    const pinned = draft.note.pinnedAt == null;
    draft.pinning = true;
    updateNotePin();
    try {
      const { pinnedAt } = await request("/api/library/" + activeDocument.id, {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ pinned }),
      });
      draft.note.pinnedAt = pinnedAt;
      void refreshDocumentResults(activeDocument.id);
      if (noteDraft === draft && documentDialog.open) {
        showStatus("document-status", pinned ? t("メモをピン留めしました。") : t("ピン留めを解除しました。"));
      }
    } catch (error) {
      if (noteDraft === draft && documentDialog.open) showStatus("document-status", error.message, true);
    } finally {
      draft.pinning = false;
      if (noteDraft === draft) updateNotePin();
    }
  });
  element("document-draft-download").addEventListener("click", () => {
    if (newDocument?.mode !== "text" || !noteDraft || newDocument.saving) return;
    const file = createDraftNoteFile();
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  documentInformation.addEventListener("close", () => {
    if (!documentInformation.open) informationView?.trigger.focus();
  });
  documentMenu.addEventListener("toggle", () => {
    if (!documentMenu.matches(":popover-open")) documentMenuView?.trigger.setAttribute("aria-expanded", "false");
  });
  // ネイティブの外側タップ処理で閉じても、同じボタンで即座に開き直さない。
  document.addEventListener("pointerdown", (event) => {
    const trigger = documentMenuView?.trigger;
    pressedMenuTrigger = documentMenu.matches(":popover-open") && trigger?.contains(event.target) ? trigger : null;
  }, true);
  document.addEventListener("pointercancel", () => { pressedMenuTrigger = null; }, true);
  documentMenu.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    closeDocumentMenu(true);
  });
  window.addEventListener("resize", positionDocumentMenu);
  document.addEventListener("scroll", (event) => {
    if (!documentMenu.contains(event.target)) positionDocumentMenu();
  }, true);
  element("document-trash").addEventListener("click", () => {
    if (!documentMenuView?.item) return;
    const view = documentMenuView;
    requestDocumentExit(() => changeDocumentTrash(view));
  });
  noteTrash.addEventListener("click", () => {
    if (!activeDocument || !activeDocumentDetails) return;
    const view = { item: activeDocument, trigger: noteTrash };
    requestDocumentExit(() => changeDocumentTrash(view));
  });
  for (const select of noteFormatControls) {
    select.addEventListener("change", (event) => changeDocumentFormat(event.target.value));
  }
  element("document-save").addEventListener("click", () => {
    if (newDocument) registerDocument();
    else saveDocument();
  });
  const editor = element("document-body");
  // プレーンテキスト欄ではTabで空白を入れ、Shift+Tabで行頭の空白を戻す。
  editor.addEventListener("keydown", (event) => {
    if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey
        || event.isComposing || !editor.isContentEditable) return;
    event.preventDefault();
    const selection = document.getSelection();
    if (!selection?.anchorNode || !editor.contains(selection.anchorNode)) return;
    const selected = selection.toString();
    if (!event.shiftKey) {
      document.execCommand("insertText", false, selected.replace(/^/gm, "  "));
    } else if (selected) {
      const unindented = selected.replace(/^(?:\t|[ \u00a0]{1,2})/gm, "");
      if (unindented !== selected) document.execCommand("insertText", false, unindented);
    } else if (selection.anchorNode.nodeType === Node.TEXT_NODE) {
      const { anchorNode, anchorOffset } = selection;
      const text = anchorNode.data;
      const start = text.slice(0, anchorOffset).lastIndexOf("\n") + 1;
      const spaces = /^(?:\t|[ \u00a0]{1,2})/.exec(text.slice(start));
      if (!spaces) return;
      selection.setBaseAndExtent(anchorNode, start, anchorNode, start + spaces[0].length);
      document.execCommand("delete");
      if (anchorNode.isConnected) selection.collapse(anchorNode, Math.max(start, anchorOffset - spaces[0].length));
    }
  });
  editor.addEventListener("paste", (event) => {
    if (!noteDraft || noteDraft.saving || newDocument?.saving) return;
    event.preventDefault();
    document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
  });
  // 添付欄をドラッグ中だけ強調し、子要素間の移動では表示を維持する。
  function clearAttachmentDropState() {
    attachmentDragDepth = 0;
    attachmentDrop.removeAttribute("data-file-over");
    attachmentDropHint.hidden = true;
  }

  attachmentDrop.addEventListener("dragenter", (event) => {
    if (!event.dataTransfer?.types.includes("Files") || !noteDraft || noteDraft.saving
        || newDocument?.saving || newDocument?.share) return;
    event.preventDefault();
    attachmentDragDepth += 1;
    attachmentDrop.setAttribute("data-file-over", "");
    attachmentDropHint.hidden = false;
  });
  attachmentDrop.addEventListener("dragleave", (event) => {
    if (!attachmentDragDepth) return;
    attachmentDragDepth -= 1;
    if (!attachmentDragDepth) clearAttachmentDropState();
  });

  // ドロップ先のタブに応じて、メモ添付かファイル登録の候補に追加する。
  for (const target of [editor, richHost, attachmentDrop, element("file-fields")]) {
    target.addEventListener("dragover", (event) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = noteDraft && !noteDraft.saving && !newDocument?.saving ? "copy" : "none";
    });
    target.addEventListener("drop", (event) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      if (target === attachmentDrop) clearAttachmentDropState();
      const files = [...event.dataTransfer.files];
      if (newDocument?.mode === "file") queueRegistrationFiles(files);
      else queueNoteFiles(files);
    }, { capture: true });
  }
  const closeConfirmation = element("note-close-confirmation");
  let documentExitFocus;
  // 確認を表示している間は、背後の本文とフッターを操作できないようにする。
  function setDocumentExitVisible(visible) {
    documentDialog.querySelector(".note-sheet").inert = visible;
    documentDialog.querySelector(".note-footer").inert = visible;
    if (!visible) closeConfirmation.close();
    else if (newDocument?.share) closeConfirmation.showModal();
    else closeConfirmation.show();
  }

  // 未保存の共有内容や編集がある場合は、編集画面内で確認する。
  function requestDocumentExit(action) {
    if (documentDialog.open && noteDraft) {
      if (noteDraft.saving || newDocument?.saving || pendingDocumentExit) return;
      const selectedFiles = newDocument && (newDocument.files.length
        || ["image-files", "image-folder"].some((id) => element(id).files.length));
      const bodyChanged = newDocument ? Boolean(editorContent(noteDraft.format).trim()) : documentBodyChanged(noteDraft);
      const labelsChanged = newDocument ? Boolean(element("document-labels").value.trim()) : documentLabelsChanged(noteDraft);
      if (newDocument?.share || bodyChanged || labelsChanged || selectedFiles
        || noteDraft.pendingFiles.length || noteDraft.removedAttachments.size) {
        documentExitFocus = documentMenu.matches(":popover-open") ? documentMenuView.trigger : document.activeElement;
        closeDocumentMenu();
        pendingDocumentExit = action;
        setDocumentExitVisible(true);
        element("note-keep-editing").focus();
        return;
      }
    }
    action();
  }

  function returnToDocumentEditor() {
    pendingDocumentExit = null;
    setDocumentExitVisible(false);
    documentExitFocus?.focus();
  }

  element("note-keep-editing").addEventListener("click", returnToDocumentEditor);
  closeConfirmation.addEventListener("cancel", (event) => {
    event.preventDefault();
    event.stopPropagation();
    returnToDocumentEditor();
  });
  element("note-discard").addEventListener("click", () => {
    const action = pendingDocumentExit;
    returnToDocumentEditor();
    action?.();
  });
  // 共有メモの破棄も、既存の閉じる操作から行う。
  async function closeDocument() {
    const draft = newDocument;
    if (!draft?.share) return documentDialog.close();
    if (draft.saving) return;
    draft.saving = true;
    updateEditorControls();
    try {
      if (draft.share.receiptId) {
        await finishReceivedShare(draft.share.receiptId);
        draft.share.clearLocation();
        closeSavedDocument();
        return;
      }
      const result = await requestIncomingShare("cancel", { ticket: draft.share.ticket });
      location.replace(result.url);
    } catch (error) {
      draft.saving = false;
      updateEditorControls();
      showStatus("document-status", error.message, true);
    }
  }

  element("document-close").addEventListener("click", () => {
    requestDocumentExit(closeDocument);
  });
  documentDialog.addEventListener("close", () => {
    if (documentDialog.open) return;
    if (newDocument) {
      newDocument = null;
      noteDraft = null;
      for (const id of ["image-files", "image-folder"]) element(id).value = "";
    }
    richEditor.close();
    filePreview?.dispose();
    filePreview = null;
    documentDialog.removeAttribute("data-shared-note");
    element("document-title").classList.add("visually-hidden");
    element("document-shared-source").hidden = true;
    renderAttachments(null);
  });
  documentDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    if (documentMenu.matches(":popover-open")) closeDocumentMenu(true);
    else if (pendingDocumentExit) returnToDocumentEditor();
    else requestDocumentExit(closeDocument);
  });
  element("text-mode").addEventListener("click", () => setMode("text"));
  element("file-mode").addEventListener("click", () => setMode("file"));
  element("file").addEventListener("change", (event) => {
    const input = event.currentTarget;
    const files = [...input.files];
    input.value = "";
    queueRegistrationFiles(files);
  });
  element("search").addEventListener("submit", search);
  element("import-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const file = element("import-file").files[0];
    if (file) runImportJob(null, file);
  });
  element("import-file").addEventListener("change", () => {
    showStatus("import-status", "");
    updateImportFile();
  });
  element("import-choose").addEventListener("click", () => element("import-file").click());
  element("import-pause").addEventListener("click", async () => {
    const job = importJobs.find((item) => item.background);
    if (!job) return;
    const button = element("import-pause");
    button.disabled = true;
    try {
      const paused = await importRequest("/api/imports/" + job.id + "/pause", { method: "POST" });
      importRevision += 1;
      importJobs = importJobs.map((item) => item.id === paused.id ? paused : item);
      showStatus("import-status", paused.state === "complete" ? importProgress(paused)
        : paused.pausing ? t("現在の処理が終わると一時停止します。") : t("一時停止しました。履歴から再開できます。"));
      renderImportState();
    } catch (error) {
      showStatus("import-status", error.message, true);
    } finally {
      button.disabled = Boolean(importJobs.find((item) => item.background)?.pausing);
      pollImports();
    }
  });
  element("reindex-library").addEventListener("click", async () => {
    const button = element("reindex-library");
    button.disabled = true;
    let after = "";
    let checked = 0;
    let incomplete = 0;
    showStatus("reindex-library-status", t("検索索引を作成しています…"));
    try {
      do {
        const { items, next } = await request("/api/search/reindex", {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ after }),
        });
        checked += items.length;
        incomplete += items.filter(({ searchStatus }) => searchStatus !== "ready").length;
        after = next;
        showStatus("reindex-library-status", t("{checked}件確認しました。検索準備が完了していない資料は{incomplete}件です。", {
          checked: numberFormat.format(checked), incomplete: numberFormat.format(incomplete),
        }), incomplete > 0);
      } while (after);
      await refreshDocumentResults();
    } catch (error) {
      showStatus("reindex-library-status", error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  // Windows・Androidの共有受信を共通のメモ編集画面へつなぐ。
  const sharePlatform = navigator.userAgentData?.platform;
  const useShareComposer = sharePlatform === "Windows" || sharePlatform === "Android"
    || /\b(?:Windows NT|Android)\b/.test(navigator.userAgent);
  const showReceivedShare = standaloneOwner ? undefined : setupShareInbox({
    request, onSaved: refreshDocumentResults, showStatus, openDraft: useShareComposer ? openBrowserShare : undefined,
  });
  element("preview-label").hidden = requireToken || accessAuth;
  element("login").hidden = !requireToken;
  if (requireToken) {
    element("login-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = element("web-token");
      const button = element("login-button");
      if (button.disabled) return;
      webToken = input.value.trim();
      input.value = "";
      button.disabled = true;
      showStatus("login-status", "");
      try {
        await refreshImportJobs();
        element("login").hidden = true;
        element("app").hidden = false;
        element("header-tools").hidden = false;
        element("lock").hidden = false;
        if (showReceivedShare) void showReceivedShare();
        else element("query").focus();
        void refreshLibrary().then(openLinkedDocument);
        scheduleLibraryPoll();
      } catch (error) {
        webToken = "";
        showStatus("login-status", error.message, true);
        input.focus();
      } finally {
        button.disabled = false;
      }
    });
    element("lock").addEventListener("click", () => location.reload());
    window.addEventListener("pagehide", () => { webToken = ""; });
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) location.reload();
    });
  } else {
    element("header-tools").hidden = false;
    if (accessAuth) {
      const logout = element("lock");
      logout.hidden = false;
      logout.setAttribute("aria-label", t("ログアウト"));
      logout.title = t("ログアウト");
      logout.addEventListener("click", async () => {
        if (!apiPrefix) {
          location.assign("/cdn-cgi/access/logout");
          return;
        }
        logout.disabled = true;
        try {
          const response = await fetch("/logout", { method: "POST", mode: "same-origin", cache: "no-store" });
          if (!response.ok) throw new Error(t("ログアウトできませんでした。もう一度お試しください。"));
          if (standaloneOwner) {
            location.replace("/login");
            return;
          }
          const accessLogout = new URL("/cdn-cgi/access/logout", location.origin);
          accessLogout.searchParams.set("returnTo", new URL("/login", location.origin).href);
          location.replace(accessLogout.href);
        } catch {
          showStatus("library-status", t("ログアウトできませんでした。もう一度お試しください。"), true);
          logout.disabled = false;
        }
      });
      if (apiPrefix) {
        window.addEventListener("pageshow", (event) => {
          if (event.persisted) location.reload();
        });
      }
    }
    if (location.pathname === shareComposerPath) {
      void refreshLibrary();
      void openIncomingShare();
    } else {
      void refreshLibrary().then(openLinkedDocument);
    }
    scheduleLibraryPoll();
    pollImports();
    void showReceivedShare?.();
  }
  // メモと添付それぞれの索引化状態を、対象の資料で再試行する。
  async function retryIndex(button, current, stillOpen, status) {
    if (!current || button.disabled) return;
    button.disabled = true;
    try {
      const state = await request("/api/files/" + current.id + "/index", { method: "POST" });
      if (!stillOpen()) return;
      showRegistrationIndex({ ...current, ...state, checkAgain: false });
      await monitorIndex(registrationIndex);
    } catch (error) {
      if (stillOpen()) showStatus(status, error.message, true);
    } finally {
      button.disabled = false;
    }
  }
  element("retry").addEventListener("click", (event) => {
    const opening = documentOpening;
    void retryIndex(event.currentTarget, registrationIndex,
      () => documentDialog.open && documentOpening === opening, "document-index-status");
  });
  attachmentRetry.addEventListener("click", () => {
    const view = attachmentDetail;
    void retryIndex(attachmentRetry, view?.index,
      () => attachmentDialog.open && attachmentDetail === view, "attachment-detail-index-status");
  });
}
