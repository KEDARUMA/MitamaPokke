import { parseDocument } from "htmlparser2";
import { marked } from "marked";

// メモの保存とダウンロードで使用する本文のMIME型。
export const NOTE_MIME_TYPES = { text: "text/plain", markdown: "text/markdown", html: "text/html" };

// 共有元の文章は、編集した書式の本文にリテラルとして追加する。
export function composeSharedNoteBody(text, shared, format) {
  const source = shared && format !== "text"
    ? "<p>" + shared.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
      .replace(/\r\n?|\n/g, "<br>") + "</p>"
    : shared;
  return [text.trim(), source].filter(Boolean).join("\n\n");
}

// 本文として描画できる要素と、読み込みを省く要素を定義する。
const TAGS = new Set("p h1 h2 h3 h4 h5 h6 ul ol li blockquote pre code strong em b i del s u br hr table thead tbody tr th td figure figcaption".split(" "));
const BLOCKS = new Set("p h1 h2 h3 h4 h5 h6 li blockquote pre br hr tr th td figure figcaption div section article".split(" "));
const OMIT = new Set("script style iframe object embed head template noscript svg math audio video canvas".split(" "));

// HTMLとMarkdownを同じ表示データと検索用テキストに変換する。
export function documentView(content, format, resolveImage) {
  if (format === "text") return { nodes: [{ tag: "p", children: [content] }], text: content };
  const html = format === "markdown" ? marked.parse(content, { async: false }) : content;
  const text = [];
  const walk = (input, depth) => {
    const nodes = [];
    for (const node of input) {
      if (node.type === "text") {
        nodes.push(node.data);
        text.push(node.data);
      } else if (node.name && !OMIT.has(node.name)) {
        if (node.name === "img") {
          const alt = node.attribs.alt ?? "";
          const path = resolveImage?.(node.attribs.src);
          if (alt) text.push(" ", alt, " ");
          if (path) nodes.push({ path, alt });
          else if (alt) nodes.push(alt);
        } else if (depth < 48) {
          const block = BLOCKS.has(node.name);
          if (block) text.push("\n");
          const children = walk(node.children ?? [], depth + 1);
          if (TAGS.has(node.name)) nodes.push({ tag: node.name, children });
          else if (block) nodes.push({ tag: "p", children });
          else for (const child of children) nodes.push(child);
          if (block) text.push("\n");
        }
      }
    }
    return nodes;
  };
  const nodes = walk(parseDocument(html).children, 0);
  return { nodes, text: text.join("").replace(/[\t\r ]+/g, " ").trim() };
}

// 編集欄のHTMLを安全なノードに変換し、選択された保存形式で組み立てる。
export function serializeEditedNote(content, format, resolveImage) {
  if (format === "text") return content;
  const { nodes } = documentView(content, "html", resolveImage);
  return nodes.map(format === "html" ? nodeHtml : nodeMarkdown).join("").trim();
}

// エディターで使う要素から、安全なHTMLの本文を生成する。
function nodeHtml(node) {
  const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  if (typeof node === "string") return escape(node);
  if (node.path) return `<img src="${node.path.split("/").map(encodeURIComponent).join("/")}" alt="${escape(node.alt)}">`;
  if (node.tag === "br" || node.tag === "hr") return "<" + node.tag + ">";
  return "<" + node.tag + ">" + node.children.map(nodeHtml).join("") + "</" + node.tag + ">";
}

// 基本の書式はMarkdown構文にし、表などはMarkdownが扱えるHTMLブロックで保つ。
function nodeMarkdown(node) {
  const escape = (text) => text.replace(/[\\`*_[\]<>#~!|+.-]/g, "\\$&");
  if (typeof node === "string") return escape(node);
  if (node.path) return "![" + escape(node.alt) + "](" + node.path.split("/").map(encodeURIComponent).join("/") + ")";
  const children = node.children.map(nodeMarkdown).join("");
  if (/^h[1-6]$/.test(node.tag)) return "\n\n" + "#".repeat(Number(node.tag[1])) + " " + children.trim() + "\n\n";
  if (node.tag === "p") return "\n\n" + children + "\n\n";
  if (["strong", "b", "em", "i", "del", "s"].includes(node.tag)) {
    const marker = ["strong", "b"].includes(node.tag) ? "**" : ["em", "i"].includes(node.tag) ? "*" : "~~";
    return marker + children + marker;
  }
  if (node.tag === "br") return "  \n";
  if (node.tag === "hr") return "\n\n---\n\n";
  return "\n\n" + nodeHtml(node) + "\n\n";
}
