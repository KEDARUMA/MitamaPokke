import { formatNoteLabels } from "../note-labels.js";
import { t } from "./messages.js";

// 日本語入力と複数タグの編集に対応する共通のラベル欄。
export function LabelAutocomplete({ id }) {
  const listId = `${id}-suggestions`;
  return <>
    <input id={id} type="text" role="combobox" aria-label={t("ラベル")} aria-autocomplete="list"
      aria-expanded="false" aria-controls={listId} autoComplete="off" placeholder="#abcd #1234" />
    <div id={listId} className="note-menu-panel label-suggestions" popover="manual" role="listbox"
      aria-label={t("ラベル候補")} />
  </>;
}

// 引用符内の空白を区切りにせず、カーソル位置のタグ全体を特定する。
function activeLabel(value, caret) {
  // 閉じていない引用符を補完するときも、後続のタグまで置き換えない。
  const tokens = /[#＃]"(?:[^"\\]|\\[\s\S])*"(?=\s|$)|[#＃]"(?:(?!\s[#＃])[^"\\]|\\[\s\S])*\\?|\S+/gu;
  for (const { 0: token, index: start } of value.matchAll(tokens)) {
    const beforeNextLabel = /^\s[#＃]/u.test(value.slice(start + token.length, start + token.length + 2));
    const end = start + (beforeNextLabel ? token.trimEnd().length : token.length);
    if (start >= caret) break;
    if (end < caret || !/^[#＃]/u.test(token)) continue;
    return { start, end, prefix: value.slice(start + 1, caret) };
  }
  return null;
}

// 検索時だけ、結合文字の表記と大文字・小文字をそろえる。
function normalizePrefix(text) {
  return text.normalize("NFC").toLowerCase();
}

// 既存の編集状態と保存処理には、通常の入力イベントで変更を通知する。
export function setupLabelAutocomplete(input, list, getLabels) {
  const dialog = input.closest("dialog");
  const sheet = input.closest(".note-sheet");
  const viewport = window.visualViewport;
  let composing = false;
  let compositionFrame = 0;
  let lastInput;
  let target;
  let candidates = [];
  let selected = -1;

  // フォーカスを入力欄に残し、選択中の候補を読み上げと表示に反映する。
  function select(index) {
    list.children[selected]?.setAttribute("aria-selected", "false");
    selected = index;
    const option = list.children[selected];
    if (!option) {
      input.removeAttribute("aria-activedescendant");
      return;
    }
    option.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", option.id);
    const { offsetTop: top, offsetHeight: height } = option;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + height > list.scrollTop + list.clientHeight) list.scrollTop = top + height - list.clientHeight;
  }

  // 候補を閉じても入力中のタグはそのまま残す。
  function close() {
    list.hidePopover();
    input.setAttribute("aria-expanded", "false");
    select(-1);
  }

  // ソフトウェアキーボードが出ている場合も、入力欄の近くの空いている側に置く。
  function position() {
    if (!list.matches(":popover-open")) return;
    const anchor = input.getBoundingClientRect();
    const sheetBounds = sheet.getBoundingClientRect();
    const viewportTop = viewport?.offsetTop ?? 0;
    const top = Math.max(viewportTop, sheetBounds.top);
    const bottom = Math.min(viewportTop + (viewport?.height ?? document.documentElement.clientHeight), sheetBounds.bottom);
    const viewportLeft = viewport?.offsetLeft ?? 0;
    const left = viewportLeft + 8;
    const right = viewportLeft + (viewport?.width ?? document.documentElement.clientWidth) - 8;
    const gap = 4;
    const above = anchor.top - top - gap - 8;
    const below = bottom - anchor.bottom - gap - 8;
    const opensBelow = below >= Math.min(list.scrollHeight, 224) || below >= above;
    const height = Math.min(224, opensBelow ? below : above);
    const visible = height >= 24 && anchor.bottom > top && anchor.top < bottom && input.getClientRects().length > 0;
    list.style.visibility = visible ? "visible" : "hidden";
    input.setAttribute("aria-expanded", String(visible));
    if (!visible) return;
    const width = Math.min(anchor.width, right - left);
    list.style.width = `${width}px`;
    list.style.maxHeight = `${height}px`;
    list.style.left = `${Math.max(left, Math.min(anchor.left, right - width))}px`;
    list.style.top = `${opensBelow ? anchor.bottom + gap : anchor.top - gap - list.offsetHeight}px`;
  }

  // カーソルを動かしたときも、その位置のタグを検索対象にする。
  function update() {
    if (composing || compositionFrame || input !== document.activeElement || input.disabled) return;
    const { value, selectionStart: caret, selectionEnd: end } = input;
    if (lastInput?.value === value && lastInput.caret === caret && lastInput.end === end) return;
    lastInput = { value, caret, end };
    target = caret === end ? activeLabel(value, caret) : null;
    if (!target?.prefix || target.prefix === '"') return close();
    const prefix = normalizePrefix(target.prefix);
    const quoted = target.prefix.startsWith('"');
    candidates = [];
    for (const label of getLabels()) {
      const text = quoted ? JSON.stringify(label) : label;
      if (!normalizePrefix(text).startsWith(prefix)) continue;
      candidates.push(label);
      if (candidates.length === 20) break;
    }
    if (!candidates.length) return close();
    select(-1);
    list.replaceChildren(...candidates.map((label, index) => {
      const option = document.createElement("div");
      option.id = `${list.id}-${index}`;
      option.dataset.index = index;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      option.textContent = `#${label}`;
      return option;
    }));
    list.scrollTop = 0;
    list.showPopover();
    position();
  }

  // 選んだ候補で編集中のタグだけを置き換える。
  function choose(index) {
    if (!list.matches(":popover-open") || input.disabled) return;
    if (lastInput?.value !== input.value || lastInput.caret !== input.selectionStart || lastInput.end !== input.selectionEnd) {
      update();
      return;
    }
    const { start, end } = target;
    const suffix = input.value.slice(end);
    const replacement = formatNoteLabels([candidates[index]]) + (suffix ? "" : " ");
    input.setRangeText(replacement, start, end, "end");
    const caret = start + replacement.length;
    lastInput = { value: input.value, caret, end: caret };
    target = null;
    close();
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  input.addEventListener("compositionstart", () => {
    composing = true;
    close();
  });
  input.addEventListener("compositionend", () => {
    composing = false;
    // 変換を確定したキーの処理と、確定後の候補表示を分ける。
    cancelAnimationFrame(compositionFrame);
    compositionFrame = requestAnimationFrame(() => {
      compositionFrame = 0;
      lastInput = null;
      update();
    });
  });
  input.addEventListener("keydown", (event) => {
    if (composing || compositionFrame || event.isComposing || event.keyCode === 229) return;
    const { key } = event;
    if (key === "Escape") {
      close();
      return;
    }
    if (input.getAttribute("aria-expanded") !== "true" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (key === "Enter" && selected >= 0) choose(selected);
    else if (key === "ArrowDown") select(Math.min(selected + 1, candidates.length - 1));
    else if (key === "ArrowUp") select(selected < 0 ? candidates.length - 1 : Math.max(selected - 1, 0));
    else return;
    event.preventDefault();
  });
  for (const type of ["input", "click", "selectionchange"]) input.addEventListener(type, update);
  input.addEventListener("blur", () => {
    composing = false;
    cancelAnimationFrame(compositionFrame);
    compositionFrame = 0;
    lastInput = null;
    close();
  });
  dialog.addEventListener("cancel", (event) => {
    if (event.target !== dialog || (!composing && !compositionFrame)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true });
  dialog.addEventListener("close", close);
  // マウスで候補を押しても、入力欄からフォーカスを移さない。
  list.addEventListener("mousedown", (event) => event.preventDefault());
  list.addEventListener("click", (event) => {
    const option = event.target.closest("[data-index]");
    if (option) choose(Number(option.dataset.index));
  });
  window.addEventListener("resize", position);
  viewport?.addEventListener("resize", position);
  viewport?.addEventListener("scroll", position);
  dialog.addEventListener("scroll", (event) => {
    if (event.target !== list) position();
  }, { capture: true });

  // サイドバーの読込中に入力を始めた場合も、一覧が届いた時点で候補を表示する。
  return () => {
    if (!lastInput || !target?.prefix) return;
    lastInput = null;
    update();
  };
}
