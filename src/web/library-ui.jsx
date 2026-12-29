import { Button, Card, Chip } from "@heroui/react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { renderVideoThumbnail } from "./video-thumbnail.js";

const roots = new WeakMap();

// 対象の子要素をReactで更新し、配置の計測は描画後に行う。
function renderRegion(container, contents) {
  let root = roots.get(container);
  if (!root) {
    root = createRoot(container);
    roots.set(container, root);
  }
  flushSync(() => root.render(contents));
}

// 動画カードは可視範囲に入ったときだけ静止画を取得する。
function LibraryVideoThumbnail({ id, url, expiresAt, videoUrl }) {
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
      <svg className="ui-icon" hidden={ready}><use href="#icon-play" /></svg>
      <canvas ref={canvas} hidden={!ready} />
    </span>
  );
}

// 本文、サムネイル、ラベルを一覧に表示する。
function LibraryCard({ item, formatLocation, imageUrl, videoUrl, onOpen, onMenu }) {
  const note = item.noteFormat || ["text/plain", "text/markdown", "text/html"].includes(item.mimeType);
  const menuButton = useRef(null);
  const thumbnail = item.thumbnailKind === "video" ? (
    <LibraryVideoThumbnail id={item.thumbnailId} url={item.thumbnail} expiresAt={item.thumbnailExpiresAt} videoUrl={videoUrl} />
  ) : item.thumbnail && <img className="card-image" src={imageUrl(item.thumbnail)} alt="" loading="lazy" />;
  return (
    <Card render={(props) => <li {...props} />} className="library-card" onClick={(event) => {
      if (!event.target.closest("button, a, summary")) onOpen(item, menuButton.current);
    }}>
      <div>
        <h3>
          <Button variant="ghost" className="card-content" onPress={(event) => onOpen(item, event.target)}
            aria-label={!item.excerpt && thumbnail ? item.name + " を開く" : undefined}>
            {thumbnail}
            {item.excerpt ? <span className="card-excerpt">{formatLocation(item)}{item.excerpt}</span>
              : !thumbnail && (note ? "メモを開く" : "資料を開く")}
          </Button>
        </h3>
      </div>
      <div className="card-actions">
        {item.labels.length > 0 && (
          <div className="label-chips">
            {item.labels.map((label) => <Chip className="label-chip" size="sm" key={label}>#{label}</Chip>)}
          </div>
        )}
        <button type="button" className="card-more icon-button" ref={menuButton}
          aria-label="メニュー" title="メニュー" aria-controls="document-menu" aria-expanded="false"
          onClick={(event) => onMenu(item, menuButton.current, event.detail === 0)}>
          <svg className="ui-icon" aria-hidden="true" focusable="false"><use href="#icon-more" /></svg>
        </button>
      </div>
    </Card>
  );
}

// 検索結果と通常の一覧でカードを共有する。
export function renderLibraryCards(container, items, actions) {
  renderRegion(container, items.map((item) => <LibraryCard key={item.id} item={item} {...actions} />));
}

// 表示中のラベルをアクセシブルなボタンで示す。
export function renderLabelNavigation(container, labels, selected, onOpen) {
  renderRegion(container, labels.map((label) => (
    <Button key={label} variant="ghost" className="icon-label"
      aria-current={label === selected ? "page" : undefined} onPress={() => onOpen(label)}>
      <svg className="ui-icon" aria-hidden="true" focusable="false"><use href="#icon-tag" /></svg>
      <span>{label}</span>
    </Button>
  )));
}

// 保存済みのエクスポートは同じ履歴から再開する。
export function renderImportHistory(container, jobs, sources, zipSources, progress, busy, onRun) {
  renderRegion(container, jobs.map((job) => (
    <li className="import-job" key={job.id}>
      <span>{sources[job.source]}　{job.fileName}　{progress(job)}</span>
      {job.state === "needs_source" ? (
        <form className="row" onSubmit={(event) => {
          event.preventDefault();
          const source = new FormData(event.currentTarget).get("source");
          if (source) onRun(job, source);
        }}>
          <select name="source" defaultValue="" required aria-label={job.fileName + " の取り込み元"} disabled={busy}>
            <option value="">取り込み元を選ぶ</option>
            {(job.candidates.length ? job.candidates : zipSources).map((source) => (
              <option key={source} value={source}>{sources[source]}</option>
            ))}
          </select>
          <Button type="submit" variant="ghost" className="icon-label" aria-label={job.fileName + " を選んだ形式で取り込む"} isDisabled={busy}>
            <svg className="ui-icon" aria-hidden="true" focusable="false"><use href="#icon-import" /></svg>
            選んで取り込む
          </Button>
        </form>
      ) : job.state !== "complete" && !(job.state === "uploading" && job.error) && (
        <Button variant="ghost" className="icon-label" aria-label={job.fileName + " の取り込みを再開"}
          isDisabled={busy} onPress={() => onRun(job)}>
          <svg className="ui-icon" aria-hidden="true" focusable="false"><use href="#icon-play" /></svg>
          取り込みを再開
        </Button>
      )}
    </li>
  )));
}
