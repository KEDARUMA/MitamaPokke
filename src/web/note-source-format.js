import { parseDocument } from "htmlparser2";
import { marked } from "marked";

// 子要素を行単位で並べられるHTMLのコンテナー。
const HTML_CONTAINERS = new Set(("html body main article section aside nav header footer div blockquote figure details "
  + "ul ol li dl dd table colgroup thead tbody tfoot tr td th").split(" "));

// インライン要素や空白が意味を持つ本文には、前後の区切りだけを付ける。
const HTML_BLOCKS = new Set([...HTML_CONTAINERS, ..."head h1 h2 h3 h4 h5 h6 p pre hr dt caption col figcaption".split(" ")]);

// HTMLがレイアウト上の空白として扱う文字だけを置換対象にする。
const HTML_SPACE = /^[\t\n\f\r ]*$/;

// レイアウトを指定した要素の周囲では空白を変更しない。
const HTML_LAYOUT_STYLE = /(?:^|;)\s*(?:all|display|white-space(?:-collapse)?)\s*:/i;

// タグや属性の表記を保ったまま、ブロックの境界だけに改行と字下げを入れる。
function formatHtml(source) {
  const changes = [];
  const tree = parseDocument(source, { withStartIndices: true, withEndIndices: true });

  // 深い入れ子や閉じタグが省略された要素では、確実に特定できる範囲だけを扱う。
  function visit(children, depth, openingEnd, closingStart) {
    if (depth > 64) return;
    const nodes = children.filter(node => node.type !== "text" || !HTML_SPACE.test(node.data));
    const blockOnly = nodes.length > 0 && nodes.every(node =>
      (HTML_BLOCKS.has(node.name) && !HTML_LAYOUT_STYLE.test(node.attribs.style ?? ""))
      || node.type === "comment" || node.name === "!doctype");
    const indent = "  ".repeat(depth);
    let previousEnd = openingEnd;
    for (const node of nodes) {
      if (blockOnly && previousEnd !== undefined) {
        addGap(previousEnd, node.startIndex, (depth === 0 ? "\n\n" : "\n") + indent);
      }
      if (HTML_CONTAINERS.has(node.name) && !HTML_LAYOUT_STYLE.test(node.attribs.style ?? "")) {
        const original = source.slice(node.startIndex, node.endIndex + 1);
        const opening = /^<[^\s/>]+(?:[^"'<>]|"[^"]*"|'[^']*')*>/.exec(original);
        const closing = /<\/([a-z][a-z\d]*)\s*>$/i.exec(original);
        if (opening && closing?.[1].toLowerCase() === node.name && closing.index >= opening[0].length) {
          visit(node.children, depth + 1, node.startIndex + opening[0].length, node.startIndex + closing.index);
        }
      }
      previousEnd = node.endIndex + 1;
    }
    if (blockOnly && closingStart !== undefined) {
      addGap(previousEnd, closingStart, "\n" + indent.slice(2));
    }
  }

  // タグの間に文字やエンティティがある場合は原文を保つ。
  function addGap(from, to, insert) {
    const current = source.slice(from, to);
    if (from <= to && current !== insert && HTML_SPACE.test(current)) changes.push({ from, to, insert });
  }

  visit(tree.children, 0);
  return changes;
}

// Markdownの段落や見出しなどの間に空行を入れ、コードやリストの内部はそのままにする。
function formatMarkdown(source) {
  const changes = [];
  const options = { gfm: true, async: false };
  let offset = 0;
  let previousEnd;
  for (const token of marked.lexer(source, options)) {
    const end = offset + token.raw.length;
    if (source.slice(offset, end) !== token.raw) return [];
    if (token.type !== "space") {
      if (previousEnd !== undefined && source.slice(previousEnd, offset) !== "\n\n") {
        changes.push({ from: previousEnd, to: offset, insert: "\n\n" });
      }
      previousEnd = end;
      while (previousEnd > offset && source[previousEnd - 1] === "\n") previousEnd--;
    }
    offset = end;
  }
  if (changes.length === 0 || offset !== source.length) return [];
  let candidate = "";
  let from = 0;
  for (const change of changes) {
    candidate += source.slice(from, change.from) + change.insert;
    from = change.to;
  }
  candidate += source.slice(from);
  // 空行でリストの詰まり方やHTMLブロックの解釈が変わる場合は適用しない。
  return marked.parse(candidate, options) === marked.parse(source, options) ? changes : [];
}

// コードエディターの選択位置と取り消し履歴を保てるよう、空白の変更範囲を返す。
export function noteSourceFormatting(source, format) {
  return format === "html" ? formatHtml(source) : formatMarkdown(source);
}
