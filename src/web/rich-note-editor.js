import { t } from "./messages.js";
import { Editor, Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Image } from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import { basicSetup } from "codemirror";
import { indentWithTab, isolateHistory } from "@codemirror/commands";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { html } from "@codemirror/lang-html";
import { markdown } from "@codemirror/lang-markdown";
import { noteImagePath } from "../note-image-path.js";
import { noteSourceFormatting } from "./note-source-format.js";
import { projectRichNote, safeNoteLink } from "./rich-note-content.js";

// リスト・表・コードブロック固有のTab操作を優先し、通常の段落では字下げする。
const noteIndent = Extension.create({
  name: "noteIndent",
  priority: 50,
  addKeyboardShortcuts() {
    const indent = (remove) => {
      const { editor } = this;
      if (!editor.isEditable) return false;
      if (editor.isActive("listItem") || editor.isActive("taskItem") || editor.isActive("table")) return true;
      return editor.commands.command(({ tr, state }) => {
        const { $from } = state.selection;
        const start = $from.start();
        if (remove) {
          const spaces = /^[ \u00a0]{1,2}/.exec($from.parent.firstChild?.text ?? "");
          if (spaces) tr.delete(start, start + spaces[0].length);
        } else {
          tr.insertText("\u00a0\u00a0", start);
        }
        return true;
      });
    };
    return { Tab: () => indent(false), "Shift-Tab": () => indent(true) };
  },
});

// 原本の相対参照は保存し、プレビューにはメモに紐づく画像のURLだけを使う。
function attachmentImages(resolveImage) {
  return Image.extend({
    parseHTML() {
      return [{ tag: "img[data-note-src]" }];
    },
    addAttributes() {
      return {
        ...this.parent?.(),
        src: { default: null, parseHTML: element => element.getAttribute("data-note-src") },
      };
    },
    renderHTML({ HTMLAttributes }) {
      const { src, ...attributes } = HTMLAttributes;
      return ["img", { ...attributes, "data-note-src": src }];
    },
    addNodeView() {
      return ({ node }) => {
        const image = document.createElement("img");
        const update = (current) => {
          image.alt = current.attrs.alt ?? "";
          image.dataset.noteSrc = current.attrs.src ?? "";
          const url = resolveImage(current.attrs.src);
          if (url && image.getAttribute("src") !== url) image.setAttribute("src", url);
          if (!url) image.removeAttribute("src");
          return true;
        };
        update(node);
        return { dom: image, update };
      };
    },
  });
}

// WYSIWYGとコードで本文を共有し、閲覧目的の切り替えだけでは原文を変更しない。
export function setupRichNoteEditor({ host, resolveImage }) {
  const visual = host.querySelector("[data-rich-visual]");
  const code = host.querySelector("[data-rich-code]");
  const notice = host.querySelector("[data-rich-notice]");
  const controls = host.querySelector("[data-rich-controls]");
  const formatSource = controls.querySelector("[data-rich-format-source]");
  const toolbar = host.querySelector("[data-rich-toolbar]");
  const headingSelect = host.querySelector("[data-rich-heading]");
  const tableMenu = host.querySelector("#note-table-menu");
  const linkMenu = host.querySelector("#note-link-menu");
  const linkForm = linkMenu.querySelector("form");
  const linkInput = linkMenu.querySelector("input");
  const linkError = linkMenu.querySelector("[role=status]");
  const removeLink = linkMenu.querySelector("[data-rich-remove-link]");
  const menuTriggers = [...host.querySelectorAll("[data-rich-menu-trigger]")];
  const buttons = [...host.querySelectorAll("[data-rich-mode]")];
  const readOnly = new Compartment();
  let editor;
  let sourceEditor;
  let format;
  let mode;
  let source = "";
  let visualSource;
  let visualBaseline;
  let projection;
  let editable = false;
  let preserveLayout = false;
  let syncing = false;

  // HTMLの編集では、文書全体の外枠と元の画像参照を本文に戻す。
  function visualHtml() {
    const body = editor.getHTML().replace(/(<img\b[^>]*?)\sdata-note-src=/gi, "$1 src=");
    return projection.prefix + body + projection.suffix;
  }

  // 編集した表示用の本文を、現在の保存形式へ戻す。
  function publishVisual() {
    if (editor.state.doc.eq(visualBaseline.doc)) {
      source = visualBaseline.source;
    } else if (editor.isEmpty && !projection.prefix) {
      source = "";
    } else {
      source = format === "markdown" ? editor.getMarkdown() : visualHtml();
    }
    visualSource = source;
  }

  // カーソル位置や選択中の段落に合わせて、コンボの表示を同期する。
  function updateHeading(current) {
    const level = current?.getAttributes("heading").level;
    headingSelect.value = level && current.isActive("heading", { level })
      ? String(level) : current?.isActive("paragraph") ? "0" : "";
  }

  function updateControls() {
    const locked = !editable || preserveLayout || Boolean(projection?.sourceOnly);
    editor?.setEditable(!locked, false);
    sourceEditor?.dispatch({ effects: readOnly.reconfigure([
      EditorState.readOnly.of(!editable), EditorView.editable.of(editable),
    ]) });
    const visualMode = mode === "visual";
    visual.hidden = !visualMode;
    code.hidden = visualMode;
    formatSource.hidden = mode !== "code";
    formatSource.disabled = !editable;
    toolbar.hidden = !visualMode || preserveLayout;
    headingSelect.hidden = !visualMode || preserveLayout;
    headingSelect.disabled = locked;
    updateHeading(editor);
    if (locked || !visualMode) closeFormatMenus();
    notice.hidden = preserveLayout || !visualMode || !projection?.sourceOnly;
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.richMode === mode));
    for (const button of controls.querySelectorAll("[data-rich-command], [data-rich-menu-trigger]")) button.disabled = locked;
  }

  function syncVisual() {
    if (preserveLayout) {
      // 元の配置を保つ回答は、編集用エディターを通さず同じ本文欄に表示する。
      if (visualSource === source && projection) return;
      projection = projectRichNote(source, format, { preserveLayout: true });
      visualSource = source;
      visual.classList.add("note-answer-display");
      visual.tabIndex = -1;
      visual.innerHTML = projection.html;
      for (const image of visual.querySelectorAll("img[data-note-src]")) {
        const url = resolveImage(image.dataset.noteSrc);
        if (url) image.src = url;
      }
      for (const link of visual.querySelectorAll("a[href]")) {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        // コピーで文字リンクになった画像を、添付がある場合だけその位置に表示する。
        const reference = link.getAttribute("href");
        const url = resolveImage(reference, true);
        if (url && !link.querySelector("img")) {
          const image = document.createElement("img");
          image.dataset.noteSrc = reference;
          image.dataset.noteLinkedImage = "";
          image.alt = link.textContent;
          image.src = url;
          link.replaceChildren(image);
        }
      }
      return;
    }
    if (visualSource === source && editor) return;
    projection = projectRichNote(source, format);
    visualSource = source;
    if (editor) {
      editor.commands.setContent(projection.html, { emitUpdate: false });
      visualBaseline = { doc: editor.state.doc, source };
      return;
    }
    editor = new Editor({
      element: visual,
      content: projection.html,
      editable: editable && !projection.sourceOnly,
      extensions: [
        StarterKit.configure({
          link: { openOnClick: false, isAllowedUri: value => Boolean(safeNoteLink(value)) },
          codeBlock: { enableTabIndentation: true, tabSize: 2 },
        }),
        Markdown.configure({ markedOptions: { gfm: true } }),
        TaskList, TaskItem.configure({ nested: true }), TableKit, attachmentImages(resolveImage), noteIndent,
      ],
      editorProps: {
        attributes: { "aria-label": t("メモ本文"), spellcheck: "true" },
        transformPastedHTML: value => projectRichNote(value, "html").html,
      },
      onSelectionUpdate({ editor: current }) { updateHeading(current); },
      onUpdate({ editor: current }) {
        updateHeading(current);
        if (current !== editor || mode !== "visual" || syncing || projection.sourceOnly) return;
        publishVisual();
      },
    });
    // 文末の空段落などを整える処理は、編集の通知や履歴を残さず読み込み時に済ませる。
    editor.view.dispatch(editor.state.tr.setMeta("preventUpdate", true).setMeta("addToHistory", false));
    // 表示用の変換結果と、その変換に使った原文を保存する。
    visualBaseline = { doc: editor.state.doc, source };
  }

  function syncCode() {
    if (!sourceEditor) {
      sourceEditor = new EditorView({
        parent: code,
        doc: source,
        extensions: [
          basicSetup,
          keymap.of([{ ...indentWithTab, preventDefault: true }]),
          format === "markdown" ? markdown() : html(),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": t("ソースコード") }),
          readOnly.of([]),
          EditorView.updateListener.of(update => {
            if (update.docChanged && !syncing) source = update.state.doc.toString();
          }),
        ],
      });
    } else if (sourceEditor.state.doc.toString() !== source) {
      syncing = true;
      sourceEditor.dispatch({ changes: { from: 0, to: sourceEditor.state.doc.length, insert: source } });
      syncing = false;
    }
  }

  function focus() {
    if (mode === "visual" && preserveLayout) visual.focus();
    else if (mode === "visual") editor?.commands.focus();
    else sourceEditor?.focus();
  }

  // ツールバーの表示が切り替わるときに書式メニューを閉じる。
  function closeFormatMenus() {
    for (const menu of toolbar.querySelectorAll("[popover]:popover-open")) menu.hidePopover();
  }

  // キーボードで狭くなった表示範囲にも書式メニューを収める。
  function positionFormatMenu(menu, trigger) {
    if (!menu.matches(":popover-open")) return;
    const anchor = trigger.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    const viewport = window.visualViewport;
    const viewportLeft = viewport?.offsetLeft ?? 0;
    const viewportTop = viewport?.offsetTop ?? 0;
    const margin = 8;
    const gap = 6;
    const left = viewportLeft + margin;
    const top = viewportTop + margin;
    const right = viewportLeft + (viewport?.width ?? clientWidth) - margin;
    const bottom = viewportTop + (viewport?.height ?? clientHeight) - margin;
    const below = Math.max(top, anchor.bottom + gap);
    const above = Math.min(bottom, anchor.top - gap);
    const spaceBelow = Math.max(0, bottom - below);
    const spaceAbove = Math.max(0, above - top);
    menu.style.maxWidth = Math.max(0, right - left) + "px";
    const menuHeight = menu.scrollHeight + menu.offsetHeight - menu.clientHeight;
    const placeBelow = menuHeight <= spaceBelow || spaceBelow >= spaceAbove;
    menu.style.maxHeight = (placeBelow ? spaceBelow : spaceAbove) + "px";
    const bounds = menu.getBoundingClientRect();
    menu.style.left = Math.max(left, Math.min(anchor.left, right - bounds.width)) + "px";
    menu.style.top = Math.max(top, placeBelow ? below : above - bounds.height) + "px";
  }

  for (const trigger of menuTriggers) {
    const menu = host.querySelector("#" + trigger.getAttribute("popovertarget"));
    menu.addEventListener("beforetoggle", (event) => {
      if (event.newState !== "open") return;
      if (menu === linkMenu) {
        linkInput.value = editor?.getAttributes("link").href ?? "";
        linkInput.removeAttribute("aria-invalid");
        linkError.textContent = "";
        removeLink.disabled = !linkInput.value;
      } else if (menu === tableMenu) {
        const inTable = editor?.isActive("table");
        for (const button of menu.querySelectorAll("button")) {
          button.disabled = button.dataset.richCommand === "table" ? Boolean(inTable) : !inTable;
        }
      }
      requestAnimationFrame(() => {
        positionFormatMenu(menu, trigger);
        if (menu === linkMenu && menu.matches(":popover-open")) {
          linkInput.focus({ preventScroll: true });
          linkInput.select();
        }
      });
    });
    // ソフトウェアキーボードの開閉や表示領域の移動に追従する。
    const updatePosition = () => positionFormatMenu(menu, trigger);
    window.addEventListener("resize", updatePosition);
    window.visualViewport?.addEventListener("resize", updatePosition);
    window.visualViewport?.addEventListener("scroll", updatePosition);
  }
  toolbar.addEventListener("scroll", closeFormatMenus);

  headingSelect.addEventListener("change", () => {
    if (!editor || !editable || projection.sourceOnly || !headingSelect.value) return;
    const level = Number(headingSelect.value);
    const chain = editor.chain().focus();
    if (level) chain.setHeading({ level }).run();
    else chain.setParagraph().run();
    updateHeading(editor);
  });

  // 入力欄を閉じてから本文にフォーカスを戻し、選択範囲のリンクを更新する。
  function applyLink(value) {
    if (!editor || !editable || projection.sourceOnly) return;
    const href = safeNoteLink(value);
    if (value.trim() && !href) {
      linkInput.setAttribute("aria-invalid", "true");
      linkError.textContent = t("リンク先を確認してください。");
      linkInput.focus();
      return;
    }
    closeFormatMenus();
    const chain = editor.chain().focus().extendMarkRange("link");
    if (href) chain.setLink({ href }).run();
    else chain.unsetLink().run();
  }

  linkForm.addEventListener("submit", (event) => {
    event.preventDefault();
    applyLink(linkInput.value);
  });
  removeLink.addEventListener("click", () => applyLink(""));

  for (const button of buttons) {
    button.addEventListener("click", () => {
      if (mode === button.dataset.richMode) return;
      mode = button.dataset.richMode;
      if (mode === "visual") syncVisual();
      else syncCode();
      updateControls();
      focus();
    });
  }

  // 通常の入力と同じ履歴・保存経路に、整形を一回の編集として渡す。
  formatSource.addEventListener("click", () => {
    if (mode !== "code" || !editable || !sourceEditor) return;
    const changes = noteSourceFormatting(sourceEditor.state.doc.toString(), format);
    if (changes.length) sourceEditor.dispatch({ changes, annotations: isolateHistory.of("full") });
    sourceEditor.focus();
  });

  // ツールバーではポインター操作でも本文の選択範囲を維持する。
  controls.addEventListener("mousedown", event => {
    if (event.target.closest("[data-rich-command], [data-rich-menu-trigger]")) event.preventDefault();
  });
  controls.addEventListener("click", event => {
    const button = event.target.closest("[data-rich-command]");
    if (!button || !editor || !editable || projection.sourceOnly) return;
    if (button.closest("[popover]")) closeFormatMenus();
    const command = button.dataset.richCommand;
    const chain = editor.chain().focus();
    if (command === "table") chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    else chain[command]().run();
  });

  return {
    load(nextFormat, value, { preserveMode = false, answerLayout = false } = {}) {
      closeFormatMenus();
      editor?.destroy();
      sourceEditor?.destroy();
      editor = sourceEditor = undefined;
      visual.replaceChildren();
      visual.classList.remove("note-answer-display");
      visual.removeAttribute("tabindex");
      preserveLayout = answerLayout;
      format = nextFormat;
      source = value;
      visualSource = undefined;
      visualBaseline = undefined;
      projection = undefined;
      if (!preserveMode) mode = "visual";
      if (mode === "code") syncCode();
      else syncVisual();
      updateControls();
    },
    setEditable(value) {
      if (editable === value) return;
      editable = value;
      updateControls();
    },
    source() { return source; },
    removeImage(path, references = []) {
      if (!editor && !preserveLayout) return;
      syncVisual();
      const encoded = path.split("/").map(encodeURIComponent).join("/");
      const matches = src => preserveLayout ? noteImagePath(src) === path : src === path || src === encoded;
      if (preserveLayout || projection.sourceOnly) {
        for (const image of visual.querySelectorAll("img[data-note-src]")) {
          if (!matches(image.dataset.noteSrc) && !references.includes(image.dataset.noteSrc.trim())) continue;
          if (Object.hasOwn(image.dataset, "noteLinkedImage")) image.replaceWith(image.alt);
          else image.removeAttribute("src");
        }
        return;
      }
      const { state, view } = editor;
      const ranges = [];
      state.doc.descendants((node, position) => {
        if (node.type.name === "image" && matches(node.attrs.src)) ranges.push([position, position + node.nodeSize]);
      });
      if (!ranges.length) return;
      const transaction = state.tr;
      for (const [from, to] of ranges.reverse()) transaction.delete(from, to);
      syncing = true;
      view.dispatch(transaction);
      syncing = false;
      publishVisual();
      if (mode === "code") syncCode();
    },
    convert(nextFormat) {
      if (nextFormat === format) return source;
      syncVisual();
      if (preserveLayout) {
        if (nextFormat === "text") return visual.innerText;
        return projection.html.replace(/(<img\b[^>]*?)\sdata-note-src=/gi, "$1 src=");
      }
      if (nextFormat === "markdown") return editor.getMarkdown();
      if (nextFormat === "html") return visualHtml();
      return editor.getText({ blockSeparator: "\n" });
    },
    focus,
    close() {
      closeFormatMenus();
      editor?.destroy();
      sourceEditor?.destroy();
      editor = sourceEditor = undefined;
      if (preserveLayout) visual.replaceChildren();
      visual.classList.remove("note-answer-display");
      visual.removeAttribute("tabindex");
      preserveLayout = false;
      projection = undefined;
      visualBaseline = undefined;
      source = "";
    },
  };
}
