import { Parser } from "htmlparser2";
import { marked } from "marked";
import { entryPath } from "./import-archive.js";

// MarkdownやHTMLブロックから同梱ファイルへのリンクだけを解決する。
export function linkedAssets(text, path, entries, isDocument) {
  const origin = "https://notes-export.invalid";
  const base = origin + "/" + path.split("/").map(encodeURIComponent).join("/");
  const found = new Set();
  const add = (href) => {
    if (!href || href.startsWith("#")) return;
    const url = URL.parse(href, base);
    if (!url || url.origin !== origin) return;
    let resolved;
    try {
      resolved = entryPath(decodeURIComponent(url.pathname.slice(1)));
    } catch {
      return;
    }
    if (resolved !== path && !isDocument(resolved) && entries.has(resolved)) found.add(resolved);
  };
  marked.walkTokens(marked.lexer(text), (token) => {
    if (token.type === "image" || token.type === "link") add(token.href);
    if (token.type === "html") {
      new Parser({ onopentag: (_name, { href, src }) => { add(href); add(src); } }).end(token.raw);
    }
  });
  return [...found];
}
