import { Button, Card, Chip } from "@heroui/react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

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

// 本文、画像、ラベルを一覧に表示する。
function LibraryCard({ item, formatLocation, imageUrl, onOpen }) {
  const note = ["text/plain", "text/markdown", "text/html"].includes(item.mimeType);
  return (
    <Card render={(props) => <li {...props} />} className="library-card" onClick={(event) => {
      if (!event.target.closest("button, a, summary")) onOpen(item);
    }}>
      <div>
        <h3>
          <Button variant="ghost" className="card-content" onPress={() => onOpen(item)}>
            {item.thumbnail && (
              <img className="card-image" src={imageUrl(item.thumbnail)} alt="添付画像" loading="lazy" />
            )}
            {item.excerpt ? <span className="card-excerpt">{formatLocation(item)}{item.excerpt}</span>
              : !item.thumbnail && (note ? "メモを開く" : "資料を開く")}
          </Button>
        </h3>
      </div>
      <div className="card-actions">
        {item.labels.length > 0 && (
          <div className="label-chips">
            {item.labels.map((label) => <Chip className="label-chip" size="sm" key={label}>#{label}</Chip>)}
          </div>
        )}
        <Button variant="ghost" className="card-more icon-button" isIconOnly
          aria-label="その他の操作を開く" title="その他の操作を開く" onPress={() => onOpen(item, true)}>
          <svg className="ui-icon" aria-hidden="true" focusable="false"><use href="#icon-more" /></svg>
        </Button>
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

// 本文のラベルと、編集メニューのラベル操作を表示する。
export function renderNoteLabels(container, labels, onRemove) {
  renderRegion(container, labels.map((label) => (
    <span className="label-chip" key={label}>
      #{label}
      {onRemove && (
        <Button variant="ghost" isIconOnly aria-label={"ラベル " + label + " を外す"}
          onPress={() => onRemove(label)}>
          <svg className="ui-icon" aria-hidden="true" focusable="false"><use href="#icon-close" /></svg>
        </Button>
      )}
    </span>
  )));
}

// 保存済みのエクスポートは同じ履歴から再開する。
export function renderImportHistory(container, jobs, sources, zipSources, progress, busy, onRun) {
  renderRegion(container, jobs.map((job) => (
    <li className="import-job" key={job.id}>
      <span>{sources[job.source][0]}　{job.fileName}　{progress(job)}</span>
      {job.state === "needs_source" ? (
        <form className="row" onSubmit={(event) => {
          event.preventDefault();
          const source = new FormData(event.currentTarget).get("source");
          if (source) onRun(job, source);
        }}>
          <select name="source" defaultValue="" required aria-label={job.fileName + " の取り込み元"} disabled={busy}>
            <option value="">取り込み元を選ぶ</option>
            {(job.candidates.length ? job.candidates : zipSources).map((source) => (
              <option key={source} value={source}>{sources[source][0]}</option>
            ))}
          </select>
          <Button type="submit" variant="ghost" aria-label={job.fileName + " を選んだ形式で取り込む"} isDisabled={busy}>
            選んで取り込む
          </Button>
        </form>
      ) : job.state !== "complete" && (
        <Button variant="ghost" aria-label={job.fileName + " の取り込みを再開"}
          isDisabled={busy} onPress={() => onRun(job)}>取り込みを再開</Button>
      )}
    </li>
  )));
}
