import { t } from "./messages.js";
import { Button, Card } from "@heroui/react";
import { Fragment, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { LibraryCardBody } from "./library-card.jsx";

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

// 本文、サムネイル、ラベルを一覧に表示する。
function LibraryCard({ item, formatLocation, imageUrl, videoUrl, loadNotePreview, onOpen, onMenu }) {
  const menuButton = useRef(null);
  const overlayMenuButton = useRef(null);
  return (
    <Card render={(props) => <li {...props} data-item-id={item.id} />} className="library-card" onClick={(event) => {
      if (!event.target.closest("button, a, summary")) {
        const layout = event.currentTarget.closest(".library-items")?.dataset.layout;
        onOpen(item, layout === "cards" ? overlayMenuButton.current : menuButton.current);
      }
    }}>
      <div className="library-card-body">
        <LibraryCardBody item={item} formatLocation={formatLocation} imageUrl={imageUrl} videoUrl={videoUrl}
          loadNotePreview={loadNotePreview}
          renderOpen={(children, label) => (
            <Button variant="ghost" className="card-content" aria-label={label}
              onPress={(event) => onOpen(item, event.currentTarget)}>{children}</Button>
          )}
          renderMenu={() => (
            <button type="button" className="card-more card-more-overlay icon-button" ref={overlayMenuButton}
              aria-label={t("メニュー")} title={t("メニュー")} aria-controls="document-menu" aria-expanded="false"
              onClick={(event) => onMenu(item, event.currentTarget, event.detail === 0)}>
              <svg className="ui-icon" aria-hidden="true" focusable="false"><use href="#icon-more" /></svg>
            </button>
          )} />
      </div>
      <div className="card-actions">
        {item.labels.length > 0 && (
          <div className="card-labels">
            {item.labels.map((label, index) => (
              <Fragment key={label}>
                {index > 0 && " "}<span className="card-label">#{label}</span>
              </Fragment>
            ))}
          </div>
        )}
        <button type="button" className="card-more card-more-list icon-button" ref={menuButton}
          aria-label={t("メニュー")} title={t("メニュー")} aria-controls="document-menu" aria-expanded="false"
          onClick={(event) => onMenu(item, event.currentTarget, event.detail === 0)}>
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

// 開いたラベルのパスをブラウザーごとに保持する。
const labelFolderStorage = "mitamapokke:open-label-folders";

// 空の階層を含む既存ラベルは、元の名前のまま一項目として扱う。
function labelTree(labels) {
  const roots = new Map();
  for (const label of labels) {
    const segments = label.split("/");
    const names = segments.every(Boolean) ? segments : [label];
    let nodes = roots;
    let path = "";
    for (const name of names) {
      path = path ? path + "/" + name : name;
      if (!nodes.has(name)) nodes.set(name, { name, path, children: new Map() });
      nodes = nodes.get(name).children;
    }
  }
  return roots;
}

// 矢印だけで開閉し、ラベル名のボタンでは一覧を絞り込む。
function LabelTree({ nodes, selected, onOpen }) {
  const [expanded, setExpanded] = useState(() => {
    try {
      const paths = JSON.parse(localStorage.getItem(labelFolderStorage));
      if (Array.isArray(paths)) return new Set(paths.filter((path) => typeof path === "string"));
    } catch {}
    return new Set();
  });

  function toggle(path) {
    const next = new Set(expanded);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setExpanded(next);
    try { localStorage.setItem(labelFolderStorage, JSON.stringify([...next])); } catch {}
  }

  function renderNodes(level, depth = 0) {
    return [...level.values()].map(({ name, path, children }) => {
      const folder = children.size > 0;
      const open = expanded.has(path);
      return (
        <li key={path}>
          <div className="label-nav-row" data-folder={folder} style={{ "--label-depth": depth }}>
            {folder && (
              <Button type="button" variant="ghost" className="label-folder-toggle" aria-expanded={open}
                aria-label={t(open ? "{name}を折りたたむ" : "{name}を展開", { name: path })} onPress={() => toggle(path)}>
                <span aria-hidden="true">{open ? "▼" : "▶"}</span>
              </Button>
            )}
            <Button type="button" variant="ghost" className="icon-label label-filter" title={path}
              aria-current={path === selected ? "page" : undefined} onPress={() => onOpen(path, folder)}>
              {!folder && (
                <svg className="ui-icon" aria-hidden="true" focusable="false"><use href="#icon-tag" /></svg>
              )}
              <span>{name}</span>
            </Button>
          </div>
          {folder && open && <ul>{renderNodes(children, depth + 1)}</ul>}
        </li>
      );
    });
  }

  return <ul className="label-tree">{renderNodes(nodes)}</ul>;
}

// 一覧の再取得後も、開閉状態を保つ。
export function renderLabelNavigation(container, labels, selected, onOpen) {
  renderRegion(container, <LabelTree nodes={labelTree(labels)} selected={selected} onOpen={onOpen} />);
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
          <select name="source" defaultValue="" required aria-label={t("{name} の取り込み元", { name: job.fileName })} disabled={busy}>
            <option value="">{t("取り込み元を選ぶ")}</option>
            {(job.candidates.length ? job.candidates : zipSources).map((source) => (
              <option key={source} value={source}>{sources[source]}</option>
            ))}
          </select>
          <Button type="submit" variant="ghost" className="icon-label" aria-label={t("{name} を選んだ形式で取り込む", { name: job.fileName })} isDisabled={busy}>
            <svg className="ui-icon" aria-hidden="true" focusable="false"><use href="#icon-import" /></svg>
            {t("選んで取り込む")}
          </Button>
        </form>
      ) : job.state !== "complete" && !(job.state === "uploading" && job.error) && (
        <Button variant="ghost" className="icon-label" aria-label={t("{name} の取り込みを再開", { name: job.fileName })}
          isDisabled={busy} onPress={() => onRun(job)}>
          <svg className="ui-icon" aria-hidden="true" focusable="false"><use href="#icon-play" /></svg>
          {t("取り込みを再開")}
        </Button>
      )}
    </li>
  )));
}
