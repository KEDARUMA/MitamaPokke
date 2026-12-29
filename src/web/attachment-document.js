import { documentView } from "../document-view.js";

// 共通の解析処理が返した表示用ノードだけをDOMに追加する。
function appendNodes(container, nodes) {
  for (const node of nodes) {
    if (typeof node === "string") {
      container.append(node);
    } else {
      const child = document.createElement(node.tag);
      appendNodes(child, node.children);
      container.append(child);
    }
  }
}

// 添付本文をスクロールと文字選択ができる閲覧領域に表示する。
export function createAttachmentDocument(name, content, format) {
  const view = document.createElement("div");
  view.className = "attachment-preview-document";
  view.tabIndex = 0;
  view.setAttribute("role", "region");
  view.setAttribute("aria-label", name);
  if (format === "text") {
    const plain = document.createElement("pre");
    plain.className = "attachment-preview-plain";
    plain.textContent = content;
    view.append(plain);
  } else {
    appendNodes(view, documentView(content, format).nodes);
  }
  return view;
}
