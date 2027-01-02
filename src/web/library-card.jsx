import { Fragment, useEffect, useRef, useState } from "react";
import { attachmentMedia } from "../attachment-types.js";
import { documentView } from "../document-view.js";
import { renderVideoThumbnail } from "./video-thumbnail.js";
import { t } from "./messages.js";
import { fileTypeIcon } from "./file-type-icon.js";

// カードで本文として扱う形式を一覧と揃える。
const NOTE_FORMATS = new Set(["text/plain", "text/markdown", "text/html"]);
// ボタン内で意味と見た目を保てるインライン書式。
const INLINE_PREVIEW_TAGS = new Set(["strong", "b", "em", "i", "del", "s", "u", "code"]);

// 本文の書式を保ち、カード内で使える要素に置き換える。
function previewNodes(nodes, prefix = "preview", listType = null) {
  return nodes.map((node, index) => {
    const key = `${prefix}-${index}`;
    if (typeof node === "string") return <Fragment key={key}>{node}</Fragment>;
    if (node.path) return node.alt ? <Fragment key={key}>{node.alt}</Fragment> : null;
    if (node.tag === "br") return <br key={key} />;
    if (node.tag === "hr") return <span key={key} className="card-preview-rule" />;
    if (node.tag === "ul" || node.tag === "ol") {
      let listItem = 0;
      return <span key={key} className={`card-preview-list card-preview-${node.tag}`}>
        {node.children.map((child, childIndex) => {
          const index = child?.tag === "li" ? listItem++ : listItem;
          return previewNode(child, `${key}-${childIndex}`, node.tag, index);
        })}
      </span>;
    }
    return previewNode(node, key, listType, index);
  });
}

// 見出しや段落をインライン要素で表し、ボタン内の構造を保つ。
function previewNode(node, key, listType, index = 0) {
  if (typeof node === "string") return <Fragment key={key}>{node}</Fragment>;
  if (node.path) return node.alt ? <Fragment key={key}>{node.alt}</Fragment> : null;
  if (node.tag === "br") return <br key={key} />;
  if (node.tag === "li") {
    const marker = listType === "ol" ? `${index + 1}. ` : "• ";
    return <span key={key} className="card-preview-list-item">{marker}{previewNodes(node.children, key)}</span>;
  }
  const children = previewNodes(node.children, key);
  if (INLINE_PREVIEW_TAGS.has(node.tag)) {
    const Tag = node.tag;
    return <Tag key={key}>{children}</Tag>;
  }
  return <span key={key} className={`card-preview-block card-preview-${node.tag}`}>{children}</span>;
}

// 縦に3:4を超える画像だけ、中央を残して表示する。
function LibraryImageThumbnail({ src }) {
  const [cropped, setCropped] = useState(false);
  useEffect(() => setCropped(false), [src]);
  return (
    <span className="card-image-frame" data-crop={cropped ? "true" : undefined}>
      <img className="card-image" src={src} alt="" loading="lazy"
        onLoad={(event) => {
          const image = event.currentTarget;
          setCropped(image.naturalHeight / image.naturalWidth > 4 / 3);
        }} />
    </span>
  );
}

// 動画カードは可視範囲に入ったときだけ静止画を取得する。
function LibraryVideoThumbnail({ id, url, expiresAt, videoUrl, videoIcon }) {
  const target = useRef(null);
  const canvas = useRef(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(false);
    const controller = new AbortController();
    renderVideoThumbnail(target.current, canvas.current,
      (signal) => videoUrl({ id, downloadUrl: url, expiresAt }, signal), controller.signal).then(() => {
      if (!controller.signal.aborted) setReady(true);
    }).catch(() => {});
    return () => controller.abort();
  }, [id, url, expiresAt, videoUrl]);
  const cropped = Boolean(ready && canvas.current?.height / canvas.current?.width > 4 / 3);
  const aspectRatio = ready && canvas.current && !cropped
    ? `${canvas.current.width} / ${canvas.current.height}` : cropped ? "3 / 4" : "16 / 9";
  return (
    <span ref={target} className="card-image-frame card-video" data-crop={cropped ? "true" : undefined}
      style={{ aspectRatio }} aria-hidden="true">
      <svg className="ui-icon" hidden={ready}><use href={videoIcon} /></svg>
      <canvas ref={canvas} hidden={!ready} />
    </span>
  );
}

// サムネイルを作れない資料には、添付カードと同じファイル形式アイコンを表示する。
function LibraryFileTypeThumbnail({ item }) {
  const fileName = item.fileName ?? item.name;
  const { kind } = attachmentMedia(item.name, item.mimeType);
  const { iconType, extension, showExtension } = fileTypeIcon(item.name, kind);
  return (
    <span className="card-image-frame card-file-type-frame" aria-hidden="true">
      <span className="attachment-placeholder">
        <svg className="ui-icon attachment-file-icon"><use href={"#icon-file-type-" + iconType} /></svg>
        {showExtension && <span className="attachment-extension">{extension}</span>}
      </span>
      <span className="card-file-name" title={fileName}>{fileName}</span>
    </span>
  );
}

// WebとChatGPTで共通の表紙と本文を組み立て、開く操作は呼び出し側で指定する。
export function LibraryCardBody({ item, formatLocation, imageUrl, videoUrl, renderOpen, number,
  renderMenu, loadNotePreview, videoIcon = "#icon-play" }) {
  const note = item.manageable !== 0 && Boolean(item.noteFormat || NOTE_FORMATS.has(item.mimeType));
  const previewTarget = useRef(null);
  const [preview, setPreview] = useState(null);
  const thumbnail = item.thumbnailKind === "video" ? (
    <LibraryVideoThumbnail id={item.thumbnailId} url={item.thumbnail} expiresAt={item.thumbnailExpiresAt}
      videoUrl={videoUrl} videoIcon={videoIcon} />
  ) : item.thumbnail ? <LibraryImageThumbnail src={imageUrl(item.thumbnail)} />
    : !note ? <LibraryFileTypeThumbnail item={item} /> : null;
  const label = !item.excerpt && thumbnail && number === undefined ? t("{name} を開く", { name: item.name }) : undefined;
  const text = item.excerpt ? formatLocation(item) + item.excerpt
    : number === undefined ? undefined : item.name;

  useEffect(() => {
    if (!note || number !== undefined || typeof loadNotePreview !== "function") return;
    const controller = new AbortController();
    const load = () => {
      void loadNotePreview(item.id, controller.signal).then((value) => {
        if (!controller.signal.aborted) setPreview(value);
      }).catch(() => {});
    };
    const target = previewTarget.current;
    if (!target || typeof IntersectionObserver === "undefined") {
      load();
      return () => controller.abort();
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      load();
    }, { rootMargin: "160px" });
    observer.observe(target);
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [item.id, item.updatedAt, loadNotePreview, note, number]);

  const hasPreview = Boolean(preview || text || (note && loadNotePreview && number === undefined));
  const textContent = hasPreview ? (
    <span className={`card-excerpt${!preview || preview.format === "text" ? " card-excerpt-plain" : ""}${note && !item.hasAttachments ? " card-excerpt-no-attachments" : ""}`} ref={previewTarget}>
      {preview ? previewNodes(documentView(preview.source, preview.format).nodes)
        : text ? <>{number === undefined ? "" : number + ". "}{text}</> : null}
      {preview?.truncated && <span className="card-preview-ellipsis">…</span>}
    </span>
  ) : !thumbnail ? (note ? t("メモを開く") : t("資料を開く")) : null;

  return (
    <div>
      <h3>
        {thumbnail && (
          <span className="card-media-region">
            {renderOpen(thumbnail, label || t("{name} を開く", { name: item.name }))}
            {!note && renderMenu?.()}
          </span>
        )}
        {textContent && (
          <span className={`card-text-region${note ? " card-text-region-note" : ""}`}>
            {renderOpen(textContent, thumbnail ? undefined : label)}
            {(note || !thumbnail) && renderMenu?.()}
          </span>
        )}
      </h3>
    </div>
  );
}

// 検索で一致した文書上の位置を抜粋に添える。
export function matchLocation(match) {
  if (match.location?.page) return t("PDF {page}ページ　", { page: match.location.page });
  if (match.location?.sheetName) return t("{name} シート {range}　", { name: match.location.sheetName, range: match.location.cellRange });
  return "";
}
