import { useEffect, useRef, useState } from "react";
import { renderVideoThumbnail } from "./video-thumbnail.js";
import { t } from "./messages.js";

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
  return (
    <span ref={target} className="card-video card-image" aria-hidden="true">
      <svg className="ui-icon" hidden={ready}><use href={videoIcon} /></svg>
      <canvas ref={canvas} hidden={!ready} />
    </span>
  );
}

// WebとChatGPTで共通の表紙と本文を組み立て、開く操作は呼び出し側で指定する。
export function LibraryCardBody({ item, formatLocation, imageUrl, videoUrl, renderOpen, number, videoIcon = "#icon-play" }) {
  const note = item.noteFormat || ["text/plain", "text/markdown", "text/html"].includes(item.mimeType);
  const thumbnail = item.thumbnailKind === "video" ? (
    <LibraryVideoThumbnail id={item.thumbnailId} url={item.thumbnail} expiresAt={item.thumbnailExpiresAt}
      videoUrl={videoUrl} videoIcon={videoIcon} />
  ) : item.thumbnail && <img className="card-image" src={imageUrl(item.thumbnail)} alt="" loading="lazy" />;
  const label = !item.excerpt && thumbnail && number === undefined ? t("{name} を開く", { name: item.name }) : undefined;
  const text = item.excerpt ? formatLocation(item) + item.excerpt
    : number === undefined ? undefined : item.name;
  const content = (
    <>
      {thumbnail}
      {text ? <span className="card-excerpt">{number === undefined ? "" : number + ". "}{text}</span>
        : !thumbnail && (note ? t("メモを開く") : t("資料を開く"))}
    </>
  );
  return <div><h3>{renderOpen(content, label)}</h3></div>;
}

// 検索で一致したページや発言の時刻を抜粋に添える。
export function matchLocation(match) {
  if (match.matchType) return t("{start}〜{end}秒　", { start: match.startSeconds, end: match.endSeconds });
  if (match.location?.page) return t("PDF {page}ページ　", { page: match.location.page });
  if (match.location?.sheetName) return t("{name} シート {range}　", { name: match.location.sheetName, range: match.location.cellRange });
  return "";
}
