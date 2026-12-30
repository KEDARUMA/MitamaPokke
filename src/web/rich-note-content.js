import { parseDocument } from "htmlparser2";
import { marked } from "marked";

// WYSIWYGに渡せる本文要素を絞り、埋め込みや外部リソースをページへ読み込まない。
const EDITABLE_TAGS = new Set("p div span h1 h2 h3 h4 h5 h6 b strong i em s strike del u a img br hr blockquote pre code ul ol li label input table colgroup col thead tbody tfoot tr th td".split(" "));
const OMIT_TAGS = new Set("script style head iframe object embed template noscript svg math video audio canvas".split(" "));
const COLUMN_ATTRIBUTES = ["colspan", "rowspan", "data-colwidth"];

// 回答の位置関係を保つ要素と、外部リソースを参照しない配置プロパティ。
const LAYOUT_TAGS = new Set(["article", "section", "figure", "figcaption", "details", "summary"]);
const LAYOUT_PROPERTIES = new Set(("display float clear flex flex-direction flex-wrap flex-grow flex-shrink flex-basis "
  + "grid-template-columns grid-template-rows grid-column grid-row gap column-gap row-gap align-items align-self "
  + "justify-content justify-items justify-self width min-width max-width height max-height aspect-ratio "
  + "object-fit vertical-align margin margin-block margin-inline margin-top margin-bottom margin-left margin-right "
  + "padding padding-block padding-inline text-align border-radius white-space word-break overflow-wrap "
  + "font-size font-weight font-style line-height text-decoration text-underline-offset").split(" "));
const LAYOUT_FUNCTIONS = new Set(["repeat", "minmax", "fit-content"]);

// 同梱した回答のHTMLに含まれる、安全な配置指定だけを表示用要素へ移す。
function applyAnswerLayout(element, style) {
  for (const declaration of (style ?? "").split(";")) {
    const separator = declaration.indexOf(":");
    if (separator < 0) continue;
    const name = declaration.slice(0, separator).trim().toLowerCase();
    const value = declaration.slice(separator + 1).trim();
    if (!LAYOUT_PROPERTIES.has(name) || !/^[\w\s.%(),/+*-]+$/.test(value) || /-\d/.test(value)
        || Array.from(value.matchAll(/([a-z-]+)\s*\(/gi)).some((match) => !LAYOUT_FUNCTIONS.has(match[1].toLowerCase()))
        || !CSS.supports(name, value)) continue;
    element.style.setProperty(name, value);
  }
}

// 通常の箇条書きとタスクが混在する場合は、順番を保ったまま分ける。
function appendLists(parent, list) {
  let group;
  let taskGroup;
  for (const item of [...list.children]) {
    const task = item.dataset.type === "taskItem";
    if (!group || task !== taskGroup) {
      group = document.createElement("ul");
      taskGroup = task;
      if (task) group.dataset.type = "taskList";
      parent.append(group);
    }
    group.append(item);
  }
}

// 既存の本文全体がHTML文書の場合は、本文の外側のメタデータを保つ。
function htmlBody(source) {
  const tree = parseDocument(source, { withStartIndices: true, withEndIndices: true });
  const html = tree.children.find((node) => node.name === "html");
  const body = (html ?? tree).children.find((node) => node.name === "body");
  if (!body || body.startIndex == null || body.endIndex == null) return { content: source, prefix: "", suffix: "" };
  const opening = /^<body\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/i.exec(source.slice(body.startIndex));
  const beforeEnd = source.slice(0, body.endIndex + 1);
  const closing = /<\/body\s*>$/i.exec(beforeEnd);
  if (!opening || !closing) return { content: source, prefix: "", suffix: "" };
  const start = body.startIndex + opening[0].length;
  return { content: source.slice(start, closing.index), prefix: source.slice(0, start), suffix: source.slice(closing.index) };
}

// リンクの表示用URLは通常のWeb・メール・相対リンクに限る。
export function safeNoteLink(value) {
  const href = value?.trim();
  if (!href || /[\u0000-\u0020\u007f\\]/.test(href) || href.startsWith("//")) return null;
  const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(href)?.[0].toLowerCase();
  return !scheme || ["https:", "http:", "mailto:"].includes(scheme) ? href : null;
}

// ソースを実行せずに描画用DOMへ変換し、扱えない要素がある場合はコード編集を案内する。
export function projectRichNote(source, format, { preserveLayout = false } = {}) {
  const parts = format === "markdown"
    ? { content: marked.parse(source, { async: false, gfm: true }), prefix: "", suffix: "" }
    : htmlBody(source);
  const fragment = document.createElement("div");
  let sourceOnly = false;

  function append(parent, nodes, depth = 0) {
    if (depth > 64 && nodes.length) {
      sourceOnly = true;
      return;
    }
    for (const node of nodes) {
      if (node.type === "text") {
        parent.append(node.data);
        continue;
      }
      const tag = node.name;
      if (!tag) {
        if (node.type === "comment" || node.type === "directive") sourceOnly = true;
        continue;
      }
      if (!EDITABLE_TAGS.has(tag) && !(preserveLayout && LAYOUT_TAGS.has(tag))) {
        sourceOnly = true;
        if (!OMIT_TAGS.has(tag)) append(parent, node.children ?? [], depth + 1);
        continue;
      }
      const attrs = node.attribs;
      if (tag === "input") {
        const item = node.parent?.name === "label" ? node.parent.parent : node.parent;
        if (attrs.type !== "checkbox" || item?.name !== "li") sourceOnly = true;
        else if (preserveLayout) {
          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.checked = Object.hasOwn(attrs, "checked");
          checkbox.disabled = true;
          parent.append(checkbox);
        }
        continue;
      }
      if (attrs.id || (attrs.style && tag !== "col" && tag !== "table")
        || Object.keys(attrs).some(key => key.startsWith("on"))) sourceOnly = true;
      const element = document.createElement(tag);
      if (preserveLayout) {
        applyAnswerLayout(element, attrs.style);
        if (tag === "details" && Object.hasOwn(attrs, "open")) element.open = true;
      }
      if (tag === "a") {
        const href = safeNoteLink(attrs.href);
        if (href) element.setAttribute("href", href);
        else if (attrs.href) sourceOnly = true;
      }
      if (tag === "img") {
        // 画像は実URLを設定せず、エディターがメモの添付だけを解決する。
        if (attrs.src) element.setAttribute("data-note-src", attrs.src);
        for (const key of ["alt", "title", "width", "height"]) {
          if (attrs[key]) element.setAttribute(key, attrs[key]);
        }
      }
      if (tag === "code" && /^language-[\w+-]+$/.test(attrs.class ?? "")) element.className = attrs.class;
      if (tag === "ol" && /^\d+$/.test(attrs.start ?? "")) element.setAttribute("start", attrs.start);
      if (tag === "td" || tag === "th") {
        for (const key of COLUMN_ATTRIBUTES) {
          if (/^\d+(?:,\d+)*$/.test(attrs[key] ?? "")) element.setAttribute(key, attrs[key]);
        }
      }
      if (tag === "li") {
        const marker = node.children.find((child) => child.name === "input" && child.attribs.type === "checkbox");
        if (attrs["data-type"] === "taskItem" || marker) {
          if (parent.localName === "ol") sourceOnly = true;
          element.setAttribute("data-type", "taskItem");
          element.setAttribute("data-checked", String(attrs["data-checked"] === "true" || marker?.attribs.checked !== undefined));
        }
      }
      append(element, node.children ?? [], depth + 1);
      if (!preserveLayout && tag === "ul" && element.querySelector(':scope > li[data-type="taskItem"]')) appendLists(parent, element);
      else parent.append(element);
    }
  }

  append(fragment, parseDocument(parts.content).children);
  return { html: fragment.innerHTML, prefix: parts.prefix, suffix: parts.suffix, sourceOnly };
}
