import { formatNoteLabels } from "../note-labels.js";
import { renderImportHistory, renderLabelNavigation, renderLibraryCards } from "./library-ui.jsx";

// 認証、検索、編集と取り込みを既存のローカルAPIにつなぐ。
export function startWorkspace() {
  // 画面の各要素をフォーム名で参照する。
  const element = (id) => document.getElementById(id);

  // 一覧などから動的に作る操作にも同じSVG定義を使う。
  function uiIcon(name) {
    const namespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(namespace, "svg");
    svg.classList.add("ui-icon");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const use = document.createElementNS(namespace, "use");
    use.setAttribute("href", "#icon-" + name);
    svg.append(use);
    return svg;
  }

  // APIから返る索引状態を画面表示に変換する。
  const stateLabels = {
    pending: "索引化を待っています",
    processing: "本文を索引化しています",
    indexed: "本文を検索できます",
    skipped: "原本を保存しました。この形式の本文は検索対象外です",
    failed: "索引化に失敗しました",
    not_indexed: "索引化されていません",
    unavailable: "索引の状態を取得できません",
  };
  const waiting = new Set(["pending", "processing"]);
  const retryable = new Set(["failed", "unavailable", "not_indexed"]);
  const semanticEnabled = document.body.dataset.semantic === "true";
  const requireToken = document.body.dataset.requireToken === "true";
  let webToken = "";
  let newDocument;
  let registrationIndex;
  let importRunning = false;
  let importJobs = [];
  let importPaused = false;
  const importSources = {
    auto: ["自動判定", "エクスポートZIP", ".zip,application/zip"],
    "google-keep": ["Google Keep", "Google TakeoutのZIP", ".zip,application/zip"],
    evernote: ["Evernote", "EvernoteのENEX", ".enex"],
    notion: ["Notion", "NotionのMarkdown・CSV ZIP", ".zip,application/zip"],
    "apple-notes": ["Apple Notes", "Apple NotesのMarkdown・PDF・ZIP", ".md,.markdown,.pdf,.zip"],
    onenote: ["OneNote", "OneNoteのノートブックZIPまたはセクション", ".zip,.one"],
  };
  const zipSources = ["google-keep", "notion", "apple-notes", "onenote"];

  // 同一オリジンのAPIだけに接続し、Web用トークンは画面のメモリから送る。
  async function request(path, options) {
    const headers = new Headers(options?.headers);
    if (webToken) headers.set("authorization", "Bearer " + webToken);
    const response = await fetch(path, { ...options, headers, mode: "same-origin", cache: "no-store" });
    if (response.status === 401) throw new Error("Webアクセストークンを確認してください。");
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.error ?? "操作に失敗しました。");
    if (!result) throw new Error("処理結果を取得できませんでした。");
    return result;
  }

  // 状況メッセージの内容と色を更新する。
  function showStatus(id, message, error = false) {
    const target = element(id);
    target.textContent = message;
    target.dataset.error = String(error);
  }

  const libraryView = { trash: false, label: "", offset: null, sequence: 0 };
  let librarySync;
  let activeDocument;
  let activeDocumentDetails;
  let documentMenuView;
  let pressedMenuTrigger;
  let pendingDocumentExit;
  let documentOpening = 0;
  const documentDialog = element("document-dialog");
  const documentMenu = element("document-menu");
  const documentMore = element("document-more");
  let noteDraft;
  let searchMatches = [];
  let libraryItems = [];
  let searchSequence = 0;
  const dateFormat = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium" });
  const textOrder = new Intl.Collator("ja-JP", { sensitivity: "base" });
  const boardLayouts = new Map();

  // 並べ替え後のDOM順で、空き位置が最も高い列からカードを詰める。
  function packBoard(board) {
    const cards = [...board.children];
    const width = board.clientWidth;
    if (board.dataset.layout !== "cards" || !width || !cards.length) {
      delete board.dataset.packed;
      return;
    }
    const styles = getComputedStyle(board);
    const gap = Number.parseFloat(styles.columnGap);
    const minimum = Number.parseFloat(styles.getPropertyValue("--card-min-width"));
    const columns = Math.max(1, Math.floor((width + gap) / (minimum + gap)));
    const cardWidth = (width - (columns - 1) * gap) / columns;
    board.dataset.packed = "";
    board.style.setProperty("--board-card-width", cardWidth + "px");
    const heights = cards.map((card) => card.getBoundingClientRect().height);
    const bottoms = Array(columns).fill(0);
    cards.forEach((card, index) => {
      const top = Math.min(...bottoms);
      const column = bottoms.indexOf(top);
      card.style.setProperty("--card-top", top + "px");
      card.style.setProperty("--card-left", column * (cardWidth + gap) + "px");
      bottoms[column] += heights[index] + gap;
    });
    board.style.setProperty("--board-height", Math.max(...bottoms) - gap + "px");
  }

  // カードの差し替えや幅の変更に合わせて、描画フレームごとに一度配置する。
  function watchBoard(board) {
    if (!boardLayouts.has(board)) {
      let frame;
      const schedule = () => {
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          packBoard(board);
        });
      };
      boardLayouts.set(board, { schedule, observer: new ResizeObserver(schedule) });
    }
    const { schedule, observer } = boardLayouts.get(board);
    observer.disconnect();
    observer.observe(board);
    for (const card of board.children) observer.observe(card);
    schedule();
  }

  // 初回は既存の原本を取り込み、再登録せずに一覧へ表示する。
  async function ensureLibrary() {
    librarySync ??= (async () => {
      while (!(await request("/api/library/sync", { method: "POST" })).complete) {
        showStatus("library-status", "保存済みの資料を一覧に追加しています…");
      }
    })().catch((error) => {
      librarySync = null;
      throw error;
    });
    await librarySync;
  }

  // 選んだ表示範囲と並べ替えを維持し、遅い応答で画面を巻き戻さない。
  async function refreshLibrary(append = false) {
    const sequence = ++libraryView.sequence;
    const list = element("library-items");
    const more = element("library-more");
    more.disabled = true;
    if (!append) {
      libraryItems = [];
      renderCards(list, libraryItems);
      more.hidden = true;
      showStatus("library-status", "資料を読み込んでいます…");
    }
    try {
      await ensureLibrary();
      if (sequence !== libraryView.sequence) return;
      const params = new URLSearchParams({
        view: libraryView.trash ? "trash" : "all",
        label: libraryView.label,
        sort: element("library-sort").value,
        direction: element("library-direction").value,
        offset: append ? libraryView.offset : 0,
      });
      const { items, labels, nextOffset } = await request("/api/library?" + params);
      if (sequence !== libraryView.sequence) return;
      renderLabelNavigation(element("library-labels"), labels, libraryView.label, (label) => openLibrary(false, label));
      libraryItems = [...libraryItems, ...items];
      renderCards(list, libraryItems);
      libraryView.offset = nextOffset;
      more.hidden = nextOffset === null;
      showStatus("library-status", list.children.length ? "" :
        libraryView.trash ? "ゴミ箱は空です。" : "表示する資料はありません。");
    } catch (error) {
      if (sequence === libraryView.sequence) showStatus("library-status", error.message, true);
    } finally {
      if (sequence === libraryView.sequence) more.disabled = false;
    }
  }

  // 検索から戻る際も、選んでいたラベルまたはゴミ箱を開く。
  function openLibrary(trash = false, label = "") {
    searchSequence += 1;
    searchMatches = [];
    libraryView.trash = trash;
    libraryView.label = label;
    element("library-title").textContent = trash ? "ゴミ箱" : label || "すべての資料";
    element("library-all").setAttribute("aria-current", !trash && !label ? "page" : "false");
    element("library-trash").setAttribute("aria-current", trash ? "page" : "false");
    element("library-browser").hidden = false;
    element("library-search").hidden = true;
    element("search-modes").hidden = true;
    element("board-compose").hidden = trash;
    element("library-back").hidden = true;
    element("search-button").disabled = false;
    element("query").value = "";
    refreshLibrary();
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
      "text/plain": "プレーンテキスト", "text/markdown": "Markdown", "text/html": "HTML",
      "application/pdf": "PDF", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Excel",
    };
    return names[item.mimeType] || item.mimeType;
  }

  // Reactでカードを更新した後、カードの寸法を計測する。
  function renderCards(container, items) {
    if (documentMenuView && container.contains(documentMenuView.trigger)) closeDocumentMenu();
    renderLibraryCards(container, items, {
      formatLocation: matchLocation, imageUrl: localOriginalUrl,
      onOpen: openDocument, onMenu: openDocumentMenu,
    });
    watchBoard(container);
  }

  // 表示中の資料をゴミ箱へ移動するか、元の一覧へ戻す。
  async function changeDocumentTrash(view) {
    const { item, trigger } = view;
    const opening = documentOpening;
    const editing = trigger === documentMore;
    const trash = element("document-trash");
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
      if (element("library-search").hidden) await refreshLibrary();
      else await search();
    } catch (error) {
      if (editing && opening === documentOpening && documentDialog.open) showStatus("document-status", error.message, true);
      else if (documentMenuView === view && documentMenu.matches(":popover-open")) showStatus("document-menu-status", error.message, true);
    } finally {
      trash.disabled = false;
    }
  }

  // 専用ダイアログに表示するファイル情報を組み立てる。
  function renderDocumentInformation(item) {
    const values = [
      ["ファイル名", item.fileName],
      ["作成日", item.createdAt == null ? "" : dateFormat.format(item.createdAt)],
      ["更新日", item.updatedAt == null ? "" : dateFormat.format(item.updatedAt)],
      ["ファイル形式", fileType(item)],
      ["サイズ", item.size == null ? "" : new Intl.NumberFormat("ja-JP").format(item.size) + " バイト"],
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

  // 一覧と編集中のメモで、一つのプルダウンと資料情報を共有する。
  function openDocumentMenu(item, trigger, keyboard = false) {
    if (!trigger?.isConnected) return;
    const sameTrigger = (documentMenu.matches(":popover-open") && documentMenuView.trigger === trigger)
      || (!keyboard && pressedMenuTrigger === trigger);
    pressedMenuTrigger = null;
    closeDocumentMenu();
    if (sameTrigger) return;
    const editing = trigger === documentMore;
    const details = item && (editing && activeDocumentDetails
      ? Promise.resolve(activeDocumentDetails) : request("/api/files/" + item.id));
    const view = { item, trigger, details };
    documentMenuView = view;
    const host = trigger.closest("dialog") ?? element("app");
    if (documentMenu.parentElement.parentElement !== host) host.append(documentMenu.parentElement);
    element("document-format-field").hidden = !editing || !noteDraft || newDocument?.mode === "file";
    element("document-information").hidden = !item;
    element("note-images").hidden = !editing || !newDocument || !isNewNote();
    element("retry").hidden = !editing || !item || !canRetryIndex(item.id);
    const trash = element("document-trash");
    trash.replaceChildren(uiIcon(item?.trashedAt ? "restore" : "trash"), item?.trashedAt ? "復元" : "ゴミ箱に移動");
    trash.hidden = !item || item.manageable === 0;
    const download = element("document-download");
    download.hidden = true;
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

  // ゴミ箱のメモは本文を開かず、復元できるメニューを表示する。
  async function openDocument(item, trigger = document.activeElement) {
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
    element("document-title").textContent = "メモ";
    const body = element("document-body");
    const related = element("document-related");
    const editable = !item.trashedAt && item.manageable !== 0;
    related.replaceChildren();
    body.textContent = "資料を読み込んでいます…";
    updateEditorControls();
    showStatus("document-status", "");
    showStatus("document-index-status", "");
    if (!documentDialog.open) documentDialog.showModal();
    try {
      const [view, note] = await Promise.all([
        request("/api/files/" + item.id),
        format ? request("/api/notes/" + item.id) : null,
      ]);
      if (opening !== documentOpening || !documentDialog.open) return;
      activeDocumentDetails = view;
      if (note) {
        if (!editable || !note.editable || note.trashedAt) {
          documentDialog.close();
          openDocumentMenu({ ...item, trashedAt: note.trashedAt }, trigger);
          if (!note.trashedAt) showStatus("document-menu-status", "このメモは本文を編集できません。");
          return;
        }
        noteDraft = { note, format: note.format, dirty: false };
        renderNoteBody();
        body.focus();
      } else if (item.thumbnail) {
        body.replaceChildren();
        const image = document.createElement("img");
        image.src = localOriginalUrl(item.thumbnail);
        image.alt = "添付画像";
        body.append(image);
      } else {
        body.textContent = item.excerpt || "ファイルを保存済みです。";
      }
      for (const parent of view.parentNotes ?? []) {
        const label = "参照元のメモ";
        if (parent.noteFormat) {
          related.append(noteEditorButton(parent, label));
        } else {
          const link = document.createElement("a");
          link.className = "download";
          link.textContent = label;
          setupDownload(link, parent);
          related.append(link);
        }
      }
    } catch (error) {
      if (opening === documentOpening && documentDialog.open) {
        body.replaceChildren();
        showStatus("document-status", error.message, true);
      }
    }
  }

  // 編集する本文とラベル欄を、保存済みのメモから復元する。
  function renderNoteBody() {
    const body = element("document-body");
    const related = element("document-related");
    element("document-labels").value = formatNoteLabels(noteDraft.note.labels);
    body.replaceChildren();
    related.replaceChildren();
    noteNodes(body, noteDraft.note.nodes, new Map(noteDraft.note.attachments.map((file) => [file.path, file])));
    const inline = new Set([...body.querySelectorAll("img")].map((image) => image.dataset.notePath));
    for (const file of noteDraft.note.attachments) {
      if (inline.has(file.path)) continue;
      if (/^image\/(?:png|jpeg|webp)$/.test(file.mimeType)) {
        const image = document.createElement("img");
        image.alt = "添付画像";
        image.src = localOriginalUrl(file.downloadUrl);
        related.append(image);
      } else {
        const link = document.createElement("a");
        link.className = "download";
        link.textContent = "添付を開く";
        setupDownload(link, file);
        related.append(link);
      }
    }
    updateEditorControls();
  }

  // メモを開いている間は、保存中を除いて本文とラベルを編集できる。
  function updateEditorControls() {
    const file = newDocument?.mode === "file";
    const editing = Boolean(noteDraft) && !file;
    const saving = Boolean(noteDraft?.saving || newDocument?.saving);
    const format = noteDraft?.format ?? "text";
    const body = element("document-body");
    body.hidden = file;
    body.dataset.format = format;
    body.classList.toggle("note-editor", editing);
    body.setAttribute("aria-readonly", String(!editing || saving));
    if (editing && !saving) body.setAttribute("contenteditable", format === "text" ? "plaintext-only" : "true");
    else body.removeAttribute("contenteditable");
    element("document-format").value = format;
    element("document-format").disabled = saving;
    element("document-more").disabled = Boolean(newDocument && file && !isNewNote());
    element("document-create-tabs").hidden = !newDocument;
    element("text-mode").disabled = saving;
    element("file-mode").disabled = saving;
    element("file-fields").hidden = !file;
    element("file").disabled = saving;
    element("document-label-field").hidden = !editing && !(file && isNewNote());
    element("document-labels").disabled = saving;
    element("note-format-tools").hidden = !editing || format === "text";
    element("document-save").hidden = !editing && !newDocument;
    element("document-save").disabled = saving;
  }

  // 形式の変更は同じ本文欄で確認し、保存まで元の版を保持する。
  function changeDocumentFormat(format) {
    if (!noteDraft || noteDraft.saving) return;
    const body = element("document-body");
    if (format !== noteDraft.format) {
      const text = body.innerText;
      if (format === "text") {
        for (const image of body.querySelectorAll("img")) {
          const preview = image.cloneNode();
          element("document-related").append(preview);
        }
        body.textContent = text;
      } else if (noteDraft.format === "text") {
        body.replaceChildren(...text.split(/\r?\n/).map((line) => {
          const paragraph = document.createElement("p");
          paragraph.append(line || document.createElement("br"));
          return paragraph;
        }));
      }
      noteDraft.format = format;
      noteDraft.dirty = true;
    }
    closeDocumentMenu();
    updateEditorControls();
    body.focus();
  }

  // ラベル欄と保存済みのパラメータを比較する。
  function documentLabelsChanged(draft) {
    return element("document-labels").value !== formatNoteLabels(draft.note.labels);
  }

  // 入力した本文を、新規保存と既存メモの編集で同じ形式に整える。
  function editorContent(format) {
    const body = element("document-body");
    if (format === "text") return body.innerText;
    const clone = body.cloneNode(true);
    for (const image of clone.querySelectorAll("img")) {
      if (image.dataset.notePath) image.setAttribute("src", image.dataset.notePath.split("/").map(encodeURIComponent).join("/"));
      else image.remove();
    }
    return clone.innerHTML;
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
    if (draft.dirty) {
      changes.format = draft.format;
      changes.content = editorContent(draft.format);
    }
    if (changes.labels === undefined && !draft.dirty) return;
    draft.saving = true;
    updateEditorControls();
    try {
      const saved = await request("/api/notes/" + item.id, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(changes),
      });
      draft.note.version = saved.version;
      if (saved.labels) draft.note.labels = saved.labels;
      const updated = draft.dirty ? await request("/api/notes/" + item.id) : draft.note;
      draft.note = updated;
      draft.format = updated.format;
      draft.dirty = false;
      item.labels = updated.labels;
      item.mimeType = { text: "text/plain", markdown: "text/markdown", html: "text/html" }[updated.format];
      item.updatedAt = updated.updatedAt;
      item.size = updated.size;
      if (element("document-information-dialog").open) renderDocumentInformation(item);
      renderNoteBody();
      showStatus("document-status", "保存しました。");
      if (element("library-search").hidden) await refreshLibrary();
      else await search();
    } catch (error) {
      showStatus("document-status", error.message, true);
    } finally {
      draft.saving = false;
      updateEditorControls();
    }
  }

  // サーバーに残った取り込み履歴から、元ファイルを再送せずに再開する。
  async function refreshImportJobs() {
    const { imports } = await request("/api/imports");
    importJobs = imports;
    renderImports();
  }

  // 再開ボタンの状態はReact側で処理中かどうかに合わせて切り替える。
  function renderImports() {
    renderImportHistory(element("import-jobs"), importJobs, importSources, zipSources, importProgress, importRunning,
      (job, source = null) => runImportJob(job, null, source));
  }

  // 新規保存、重複、ゴミ箱をそれぞれ件数で表示する。
  function importProgress(job) {
    const trash = job.source === "google-keep" ? `、ゴミ箱 ${job.trashed}件` : "";
    const count = `新規 ${job.imported}件、登録済み ${job.duplicates}件` + trash;
    if (job.state === "complete") return "完了　" + count;
    if (job.state === "uploading") return "ファイルの保存状況を確認できます";
    if (job.state === "needs_source") return job.error;
    const progress = job.total === null ? `${job.processed}件処理済み` : `${job.processed}/${job.total}件`;
    return job.error ? progress + "　" + job.error : progress + "　" + count;
  }

  // 一時停止は現在の処理単位が終わってから止める。
  async function runImportJob(job, file = null, source = null) {
    if (importRunning) return;
    importRunning = true;
    importPaused = false;
    element("import-upload").disabled = true;
    element("import-source").disabled = true;
    element("import-pause").hidden = !job;
    renderImports();
    try {
      if (file) {
        showStatus("import-status", "エクスポートファイルを保存しています…");
        job = await request("/api/imports", {
          method: "POST", headers: { "content-type": "application/octet-stream",
            "x-import-format": source, "x-file-name": encodeURIComponent(file.name) },
          body: file,
        });
        element("import-file").value = "";
      }
      element("import-pause").hidden = false;
      element("import-pause").disabled = false;
      do {
        const message = job.source === "auto"
          ? (job.state === "needs_source" ? "保存済みZIPを取り込んでいます…" : "保存済みZIPの書き出し元を確認しています…")
          : importSources[job.source][0] + "の取り込み中。 " + importProgress(job);
        showStatus("import-status", message);
        const headers = !file && source ? { "x-import-format": source } : undefined;
        job = await request("/api/imports/" + job.id + "/run", { method: "POST", headers });
        source = null;
        if (job.state === "processing" && !importPaused) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      } while (!importPaused && ["queued", "processing"].includes(job.state));
      const prefix = importPaused && job.state !== "complete" ? "一時停止しました。 " : "";
      showStatus("import-status", prefix + importProgress(job), job.state === "failed");
    } catch (error) {
      showStatus("import-status", error.message, true);
    } finally {
      importRunning = false;
      renderImports();
      element("import-upload").disabled = false;
      element("import-source").disabled = false;
      element("import-pause").hidden = true;
      await refreshImportJobs().catch((error) => showStatus("import-status", error.message, true));
      await refreshLibrary();
    }
  }

  // 一覧では状態を表示し、開いたときだけ添付とチェック項目を取得する。
  function importedDetails(match) {
    const details = document.createElement("details");
    details.className = "import-detail";
    const summary = document.createElement("summary");
    const info = match.keep ?? match.sourceNote;
    summary.textContent = match.keep
      ? ["Google Keep", info.isPinned && "ピン留め", info.isArchived && "アーカイブ", ...info.labels].filter(Boolean).join(" · ")
      : [importSources[info.source][0], ...(info.hierarchy ?? []), ...(info.tags ?? [])].join(" · ");
    const content = document.createElement("div");
    details.append(summary, content);
    details.addEventListener("toggle", async () => {
      if (!details.open || content.dataset.loaded) return;
      content.dataset.loaded = "true";
      try {
        const view = await request("/api/files/" + match.id);
        const note = view.keep ?? view.sourceNote;
        const dates = document.createElement("p");
        const format = (value) => new Date(value).toLocaleString("ja-JP");
        const created = view.keep ? note.createdTimestampUsec / 1000 : note.createdAt;
        const updated = view.keep ? note.userEditedTimestampUsec / 1000 : note.updatedAt;
        dates.textContent = [created && "作成 " + format(created), updated && "更新 " + format(updated)]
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
            note.textAvailable === false && "検索用の文字を取得できませんでした。",
            note.warningCount && `セクションの読み取り時に${note.warningCount}件の警告がありました。`,
            note.missingAttachments?.length && `元セクションから取得できない添付　${note.missingAttachments.join("、")}`,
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
          link.textContent = "OneNoteの元セクションをダウンロード";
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
  function openNewDocument() {
    closeDocumentMenu();
    newDocument = { mode: "text", saving: false };
    activeDocument = null;
    activeDocumentDetails = null;
    registrationIndex = null;
    noteDraft = { note: { labels: [] }, format: "text", dirty: false };
    element("document-title").textContent = "新規登録";
    element("document-body").replaceChildren();
    element("document-related").replaceChildren();
    for (const id of ["document-labels", "file", "image-files", "image-folder"]) element(id).value = "";
    element("note-images").open = false;
    showStatus("document-index-status", "");
    setMode("text");
    documentDialog.showModal();
    element("document-body").focus();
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
    if (/\.(md|markdown)$/i.test(file?.name ?? "")) return "markdown";
    if (/\.html?$/i.test(file?.name ?? "")) return "html";
    return null;
  }

  // ファイルタブでも、MarkdownとHTMLはラベルと画像を受け付ける。
  function isNewNote() {
    return newDocument?.mode === "text" || Boolean(fileNoteFormat(element("file").files[0]));
  }

  // 期限切れの場合でも原本の参照リンクを更新できるようにする。
  function setupDownload(link, result) {
    link.href = result.downloadUrl;
    link.download = result.fileName;
    link.onclick = async (event) => {
      if (Date.parse(result.expiresAt) > Date.now()) return;
      event.preventDefault();
      try {
        const fresh = await request("/api/files/" + result.id);
        setupDownload(link, fresh);
        window.location.assign(fresh.downloadUrl);
      } catch (error) {
        showStatus(link.id === "document-download" ? "document-menu-status" : "document-status", error.message, true);
      }
    };
  }

  // 新規登録後に再確認が必要な場合だけ、メニューに操作を出す。
  function canRetryIndex(id) {
    return registrationIndex?.id === id && (registrationIndex.checkAgain
      || retryable.has(registrationIndex.indexStatus) || retryable.has(registrationIndex.semanticStatus));
  }

  // 索引化の進行とエラーは、共通の編集画面に表示する。
  function showRegistrationIndex(value) {
    registrationIndex = value;
    const failed = [value.indexStatus, value.semanticStatus].find((status) => retryable.has(status));
    showStatus("document-index-status", failed ? stateLabels[failed] :
      indexing(value) ? "索引化しています…" : "", Boolean(failed));
    element("retry-label").textContent = value.checkAgain ? "索引化を再確認" : "索引化を再試行";
    if (documentMenuView?.item?.id === value.id) element("retry").hidden = !canRetryIndex(value.id);
  }

  // 表示用の要素からDOMを作り、原本のHTMLや外部画像をページに読み込まない。
  function localOriginalUrl(url) {
    const signed = new URL(url);
    return signed.pathname + signed.search;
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

  // 添付の参照元からも、同じ編集画面を開く。
  function noteEditorButton(item, label) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "icon-label";
    button.append(uiIcon("edit"), label);
    button.addEventListener("click", () => {
      requestDocumentExit(() => {
        if (documentDialog.open) documentDialog.close();
        openDocument(item, button);
      });
    });
    return button;
  }

  // ファイル選択とフォルダー選択を相対パス付きのフォームにまとめる。
  function noteForm(format, content, name, editor) {
    const form = new FormData();
    form.set("format", format);
    form.set("body", typeof content === "string" ? new Blob([content]) : content, name);
    form.set("labels", element("document-labels").value);
    if (editor) form.set("editor", "1");
    for (const file of element("image-files").files) form.append("image:" + file.name, file);
    for (const file of element("image-folder").files) {
      if (!/\.(png|jpe?g|webp)$/i.test(file.name)) continue;
      const path = file.webkitRelativePath.split("/").slice(1).join("/");
      form.append("image:" + path, file);
    }
    return form;
  }

  // 部分一致と意味検索のいずれかの索引が処理中かを判定する。
  function indexing(value) {
    return waiting.has(value.indexStatus) || waiting.has(value.semanticStatus);
  }

  // 処理中の索引を、この資料を表示している間だけ確認する。
  async function monitorIndex(value) {
    try {
      for (let attempt = 0; attempt < 24 && indexing(value); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        if (!documentDialog.open || activeDocument?.id !== value.id || registrationIndex !== value) return;
        const status = await request("/api/files/" + value.id + "/index");
        if (!documentDialog.open || activeDocument?.id !== value.id || registrationIndex !== value) return;
        value = { ...value, ...status };
        showRegistrationIndex(value);
      }
      if (indexing(value)) showRegistrationIndex({ ...value, checkAgain: true });
      else if (element("library-search").hidden) await refreshLibrary();
      else await search();
    } catch (error) {
      if (documentDialog.open && activeDocument?.id === value.id && registrationIndex === value) {
        showStatus("document-index-status", error.message, true);
      }
    }
  }

  // 共通の保存操作で、本文の新規作成かファイルの登録を行う。
  async function registerDocument() {
    const draft = newDocument;
    if (!draft || draft.saving) return;
    const text = draft.mode === "text";
    const content = text ? editorContent(noteDraft.format) : element("file").files[0];
    if (!content || (text && !element("document-body").innerText.trim())) {
      showStatus("document-status", text ? "本文を入力してください。" : "ファイルを選択してください。", true);
      return;
    }
    const format = text ? noteDraft.format : fileNoteFormat(content);
    const extension = { text: ".txt", markdown: ".md", html: ".html" }[format];
    const name = text ? "メモ" + extension : content.name;
    draft.saving = true;
    updateEditorControls();
    showStatus("document-status", "保存しています…");
    let result;
    try {
      result = await request(format ? "/api/notes" : "/api/files", format ? {
        method: "POST", body: noteForm(format, content, name, text),
      } : {
        method: "POST",
        headers: {
          "content-type": content.type || "application/octet-stream",
          "x-file-name": encodeURIComponent(name),
        },
        body: content,
      });
    } catch (error) {
      draft.saving = false;
      updateEditorControls();
      showStatus("document-status", error.message, true);
      return;
    }
    await openDocument(result, element("open-register"));
    if (documentDialog.open && activeDocument === result) {
      showStatus("document-status", "保存しました。");
      showRegistrationIndex(result);
      if (indexing(result)) void monitorIndex(result);
    }
    if (element("library-search").hidden) await refreshLibrary();
    else await search();
  }

  // 検索で一致したページや発言の時刻を抜粋に添える。
  function matchLocation(match) {
    if (match.matchType) return `${match.startSeconds}〜${match.endSeconds}秒　`;
    if (match.location?.page) return `PDF ${match.location.page}ページ　`;
    if (match.location?.sheetName) return `${match.location.sheetName} シート ${match.location.cellRange}　`;
    return "";
  }

  // 検索結果も通常の一覧と同じ項目で並べ替えて表示する。
  function renderSearchMatches() {
    const sort = element("library-sort").value;
    const direction = element("library-direction").value === "asc" ? 1 : -1;
    const searchValue = {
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
    renderCards(element("results"), ordered);
  }

  // 検索は上部バーから実行し、結果のカードから資料を開けるようにする。
  async function search(event) {
    event?.preventDefault();
    const query = element("query").value.trim();
    const button = element("search-button");
    if (button.disabled) return;
    if (!query) {
      openLibrary(libraryView.trash, libraryView.label);
      return;
    }
    const sequence = ++searchSequence;
    searchMatches = [];
    renderSearchMatches();
    button.disabled = true;
    element("library-browser").hidden = true;
    element("library-search").hidden = false;
    element("board-compose").hidden = true;
    element("library-back").hidden = false;
    element("search-modes").hidden = !semanticEnabled;
    element("library-title").textContent = "検索結果";
    element("search-status").classList.remove("visually-hidden");
    showStatus("search-status", "検索しています…");
    try {
      await ensureLibrary();
      if (sequence !== searchSequence) return;
      const { results: matches, semanticUnavailable } = await request("/api/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query, mode: semanticEnabled ? element("search-mode").value : "text", includeLibrary: true }),
      });
      if (sequence !== searchSequence) return;
      const message = matches.length ? matches.length + "件見つかりました。" : "一致する資料がありません。";
      showStatus("search-status", semanticUnavailable ? message + " 意味検索は利用できず、部分一致のみの結果です。" : message,
        semanticUnavailable);
      element("search-status").classList.toggle("visually-hidden", matches.length > 0 && !semanticUnavailable);
      searchMatches = matches.map((match) => ({
        name: match.sourceNote?.title || match.keep?.title || match.fileName,
        labels: [],
        manageable: 0,
        ...match,
      }));
      renderSearchMatches();
    } catch (error) {
      if (sequence === searchSequence) showStatus("search-status", error.message, true);
    } finally {
      if (sequence === searchSequence) button.disabled = false;
    }
  }

  function refreshSortedView() {
    if (element("library-search").hidden) refreshLibrary();
    else renderSearchMatches();
  }

  element("open-register").addEventListener("click", openNewDocument);
  element("open-settings").addEventListener("click", () => {
    element("settings-dialog").showModal();
    refreshImportJobs().catch((error) => showStatus("import-status", error.message, true));
  });
  element("library-all").addEventListener("click", () => openLibrary());
  element("library-trash").addEventListener("click", () => openLibrary(true));
  element("library-back").addEventListener("click", () => openLibrary(libraryView.trash, libraryView.label));
  element("library-sort").addEventListener("change", refreshSortedView);
  element("library-direction").addEventListener("change", refreshSortedView);
  element("search-mode").addEventListener("change", () => search());
  const sortMenu = element("sort-menu");
  document.addEventListener("click", (event) => {
    if (sortMenu.open && !sortMenu.contains(event.target)) sortMenu.open = false;
  });
  sortMenu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && sortMenu.open) {
      sortMenu.open = false;
      sortMenu.querySelector("summary").focus();
    }
  });
  element("library-more").addEventListener("click", () => refreshLibrary(true));
  element("library-cards").addEventListener("click", () => setLibraryLayout("cards"));
  element("library-list").addEventListener("click", () => setLibraryLayout("list"));
  const documentInformation = element("document-information-dialog");
  let informationView;
  documentMore.addEventListener("click", (event) => {
    if (activeDocument || newDocument) openDocumentMenu(activeDocument, documentMore, event.detail === 0);
  });
  element("document-information").addEventListener("click", () => {
    const view = documentMenuView;
    if (!view?.item) return;
    informationView = view;
    closeDocumentMenu();
    renderDocumentInformation(view.item);
    const source = element("document-information-source");
    source.replaceChildren();
    showStatus("document-information-status", "");
    documentInformation.showModal();
    view.details.then((metadata) => {
      if (informationView !== view || !documentInformation.open) return;
      if (metadata.keep || metadata.sourceNote) source.append(importedDetails(metadata));
    }, (error) => {
      if (informationView === view && documentInformation.open) showStatus("document-information-status", error.message, true);
    });
  });
  documentInformation.addEventListener("close", () => {
    if (!documentInformation.open) informationView?.trigger.focus();
  });
  documentMenu.addEventListener("toggle", () => {
    if (!documentMenu.matches(":popover-open")) documentMenuView?.trigger.setAttribute("aria-expanded", "false");
  });
  element("note-images").addEventListener("toggle", positionDocumentMenu);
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
  element("document-format").addEventListener("change", (event) => changeDocumentFormat(event.target.value));
  element("document-save").addEventListener("click", () => {
    if (newDocument) registerDocument();
    else saveDocument();
  });
  const editor = element("document-body");
  editor.addEventListener("input", () => { if (noteDraft && !noteDraft.saving) noteDraft.dirty = true; });
  editor.addEventListener("paste", (event) => {
    if (!noteDraft || noteDraft.saving || newDocument?.saving) return;
    event.preventDefault();
    document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
  });
  editor.addEventListener("drop", (event) => event.preventDefault());
  element("note-format-tools").addEventListener("pointerdown", (event) => {
    if (event.target.closest("[data-command]")) event.preventDefault();
  });
  element("note-format-tools").addEventListener("click", (event) => {
    const button = event.target.closest("[data-command]");
    if (!button || !noteDraft || noteDraft.saving || newDocument?.saving) return;
    editor.focus();
    if (document.execCommand(button.dataset.command, false, button.dataset.value ?? null)) noteDraft.dirty = true;
  });
  const closeConfirmation = element("note-close-confirmation");
  let documentExitFocus;
  // 確認を表示している間は、背後の本文とフッターを操作できないようにする。
  function setDocumentExitVisible(visible) {
    closeConfirmation.hidden = !visible;
    documentDialog.querySelector(".note-sheet").inert = visible;
    documentDialog.querySelector(".note-footer").inert = visible;
  }

  // 変更がある場合は、ブラウザの確認ダイアログを使わず編集画面内で確認する。
  function requestDocumentExit(action) {
    if (documentDialog.open && noteDraft) {
      if (noteDraft.saving || newDocument?.saving || pendingDocumentExit) return;
      const selectedFiles = newDocument && ["file", "image-files", "image-folder"].some((id) => element(id).files.length);
      if (noteDraft.dirty || documentLabelsChanged(noteDraft) || selectedFiles) {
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
  element("note-discard").addEventListener("click", () => {
    const action = pendingDocumentExit;
    returnToDocumentEditor();
    action?.();
  });
  element("document-close").addEventListener("click", () => {
    requestDocumentExit(() => documentDialog.close());
  });
  documentDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    if (documentMenu.matches(":popover-open")) closeDocumentMenu(true);
    else if (pendingDocumentExit) returnToDocumentEditor();
    else requestDocumentExit(() => documentDialog.close());
  });
  element("text-mode").addEventListener("click", () => setMode("text"));
  element("file-mode").addEventListener("click", () => setMode("file"));
  element("file").addEventListener("change", updateEditorControls);
  element("search").addEventListener("submit", search);
  element("import-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const file = element("import-file").files[0];
    if (file) runImportJob(null, file, element("import-source").value);
  });
  element("import-source").addEventListener("change", (event) => {
    const [, label, accept] = importSources[event.target.value];
    element("import-file-label").textContent = label;
    element("import-file").accept = accept;
    element("import-file").value = "";
  });
  element("import-pause").addEventListener("click", () => {
    importPaused = true;
    element("import-pause").disabled = true;
  });
  element("preview-label").hidden = requireToken;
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
        element("query").focus();
        refreshLibrary();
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
    refreshLibrary();
  }
  element("retry").addEventListener("click", async () => {
    if (!registrationIndex || element("retry").disabled) return;
    const current = registrationIndex;
    const button = element("retry");
    button.disabled = true;
    try {
      const state = await request("/api/files/" + current.id + "/index", { method: "POST" });
      if (registrationIndex?.id !== current.id) return;
      showRegistrationIndex({ ...current, ...state, checkAgain: false });
      await monitorIndex(registrationIndex);
    } catch (error) {
      showStatus("document-index-status", error.message, true);
    } finally {
      button.disabled = false;
    }
  });
}
