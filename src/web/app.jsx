import { t } from "./messages.js";
import { languages, localeCookie, supportedLocale } from "../locale.js";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { Button } from "@heroui/react";
import { startWorkspace } from "./workspace.js";
import { LabelAutocomplete } from "./label-autocomplete.jsx";
import brandIcon from "../../assets/mitamapokke-icon.svg";
import fileIconSprite from "../../assets/file-icons/file-icons.svg";
import playbackIconSprite from "../../assets/material-symbols/playback.svg";

// 認証が済んだ後に表示する既存の資料ワークスペース。
function App() {
  const requireToken = document.body.dataset.requireToken === "true";
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [documentMenuHost] = useState(() => document.createElement("div"));
  useEffect(() => {
    document.getElementById("app").append(documentMenuHost);
    queueMicrotask(startWorkspace);
  }, [documentMenuHost]);
  return (
    <>
      <IconDefinitions />
      <span className="icon-definitions" aria-hidden="true" dangerouslySetInnerHTML={{ __html: fileIconSprite }} />
      <span className="icon-definitions" aria-hidden="true" dangerouslySetInnerHTML={{ __html: playbackIconSprite }} />
      <Header sidebarOpen={sidebarOpen} onToggleSidebar={() => setSidebarOpen((open) => !open)} />
      <Login />
      <main id="app" hidden={requireToken}>
        <ShareInbox />
        <p className="status board-status" id="library-index-status" role="status" />
        <LibraryWorkspace sidebarOpen={sidebarOpen} />
        <LibraryDropConfirmationDialog />
        <TrashConfirmationDialog />
        <ImportDialog />
        <dialog className="panel import-close-confirm" id="import-close-confirm" aria-labelledby="import-close-heading"
          aria-describedby="import-close-description">
          <h2 id="import-close-heading">{t("インポート画面を閉じますか？")}</h2>
          <div id="import-close-description">
            <p>{t("画面を閉じても、インポートは続きます。")}</p>
            <p>{t("設定から「インポート」を開き直すと、進捗を確認できます。")}</p>
          </div>
          <form method="dialog" className="row import-actions">
            <button type="submit" value="stay" data-modal-close="" autoFocus>{t("表示を続ける")}</button>
            <button type="submit" className="primary" value="close">{t("閉じる")}</button>
          </form>
        </dialog>
        <NoteDialog />
        <AttachmentDetailDialog />
        <AttachmentPreviewDialog />
        <ParentNotesDialog />
        <DocumentInformationDialog />
        {createPortal(<DocumentMenu />, documentMenuHost)}
      </main>
    </>
  );
}

function IconDefinitions() {
  return (
    <svg className={"icon-definitions"} xmlns={"http://www.w3.org/2000/svg"} aria-hidden={"true"} focusable={"false"}>
      <symbol id={"icon-search"} viewBox={"0 0 24 24"}>
        <circle cx={"10.75"} cy={"10.75"} r={"5.75"} />
        <path d={"m15 15 4.5 4.5"} />
      </symbol>
      <symbol id={"icon-close"} viewBox={"0 0 24 24"}><path d={"m6 6 12 12M18 6 6 18"} /></symbol>
      <symbol id="icon-import" viewBox="0 0 24 24"><path d="M12 3v12m-4-4 4 4 4-4M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" /></symbol>
      <symbol id="icon-info" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v5m0-8h.01" />
      </symbol>
      <symbol id="icon-sidebar" viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M9.5 5v14" /></symbol>
      <symbol id={"icon-cards"} viewBox={"0 0 24 24"}>
        <rect x={"4"} y={"4"} width={"6.5"} height={"6.5"} rx={"1"} />
        <rect x={"13.5"} y={"4"} width={"6.5"} height={"6.5"} rx={"1"} />
        <rect x={"4"} y={"13.5"} width={"6.5"} height={"6.5"} rx={"1"} />
        <rect x={"13.5"} y={"13.5"} width={"6.5"} height={"6.5"} rx={"1"} />
      </symbol>
      <symbol id={"icon-list"} viewBox={"0 0 24 24"}>
        <rect x={"4"} y={"4.5"} width={"16"} height={"5"} rx={"1"} />
        <rect x={"4"} y={"14.5"} width={"16"} height={"5"} rx={"1"} />
      </symbol>
      <symbol id={"icon-settings"} viewBox={"0 0 24 24"}>
        <path d={"M4 7h16M4 12h16M4 17h16"} />
        <circle cx={"8"} cy={"7"} r={"2"} fill={"var(--panel)"} />
        <circle cx={"15"} cy={"12"} r={"2"} fill={"var(--panel)"} />
        <circle cx={"10"} cy={"17"} r={"2"} fill={"var(--panel)"} />
      </symbol>
      <symbol id={"icon-chevron"} viewBox={"0 0 24 24"}><path d={"m6 9 6 6 6-6"} /></symbol>
      <symbol id="icon-previous" viewBox="0 0 24 24"><path d="M6 5v14m12-13-9 6 9 6Z" /></symbol>
      <symbol id="icon-next" viewBox="0 0 24 24"><path d="M18 5v14M6 6l9 6-9 6Z" /></symbol>
      <symbol id="icon-open-tab" viewBox="0 0 24 24"><path d="M14 4h6v6m0-6-9 9m8 1v5H5V5h5" /></symbol>
      <symbol id="icon-play" viewBox="0 0 24 24"><path d="m8 5 11 7-11 7Z" fill="currentColor" /></symbol>
      <symbol id="icon-pause" viewBox="0 0 24 24"><path d="M9 5v14m6-14v14" /></symbol>
      <symbol id="icon-volume" viewBox="0 0 24 24"><path d="M3 9h4l5-4v14l-5-4H3Zm13 0a4 4 0 0 1 0 6m2-9a8 8 0 0 1 0 12" /></symbol>
      <symbol id="icon-mute" viewBox="0 0 24 24"><path d="M3 9h4l5-4v14l-5-4H3Zm13 0 5 6m0-6-5 6" /></symbol>
      <symbol id="icon-fullscreen" viewBox="0 0 24 24"><path d="M9 5H5v4m10-4h4v4M5 15v4h4m10-4v4h-4" /></symbol>
      <symbol id={"icon-lock"} viewBox={"0 0 24 24"}>
        <rect x={"5"} y={"10"} width={"14"} height={"10"} rx={"2"} />
        <path d={"M8 10V7a4 4 0 0 1 8 0v3m-4 4v2"} />
      </symbol>
      <symbol id={"icon-notes"} viewBox={"0 0 24 24"}>
        <path d={"M6 3h8l4 4v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"} />
        <path d={"M14 3v5h4M8 12h6m-6 4h6"} />
      </symbol>
      <symbol id="icon-file" viewBox="0 0 24 24">
        <path d="M6 3h8l4 4v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM14 3v5h4" />
      </symbol>
      <symbol id="icon-paperclip" viewBox="0 0 24 24">
        <path d="m9 13 6-6a2 2 0 0 1 3 3l-8 8a4 4 0 0 1-6-6l8-8a5.5 5.5 0 0 1 8 8l-8 8" />
      </symbol>
      <symbol id={"icon-tag"} viewBox={"0 0 24 24"}>
        <path d={"M4 5a1 1 0 0 1 1-1h7l8 8a1.5 1.5 0 0 1 0 2l-6 6a1.5 1.5 0 0 1-2 0l-8-8Z"} />
        <circle cx={"8"} cy={"8"} r={"1"} />
      </symbol>
      <symbol id={"icon-trash"} viewBox={"0 0 24 24"}><path d={"M4 6h16M9 6V4h6v2M6 6l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M10 10v6m4-6v6"} /></symbol>
      <symbol id={"icon-plus"} viewBox={"0 0 24 24"}><path d={"M12 5v14M5 12h14"} /></symbol>
      <symbol id={"icon-more"} viewBox={"0 0 24 24"}>
        <g fill={"currentColor"} stroke={"none"}>
          <circle cx={"12"} cy={"5"} r={"1.65"} />
          <circle cx={"12"} cy={"12"} r={"1.65"} />
          <circle cx={"12"} cy={"19"} r={"1.65"} />
        </g>
      </symbol>
      <symbol id={"icon-bold"} viewBox={"0 0 24 24"}><path d={"M7 12h6a3.5 3.5 0 0 0 0-7H7v14h7a3.5 3.5 0 0 0 0-7H7Z"} /></symbol>
      <symbol id={"icon-italic"} viewBox={"0 0 24 24"}><path d={"M11 5h7M6 19h7m1.5-14-5 14"} /></symbol>
      <symbol id={"icon-bullets"} viewBox={"0 0 24 24"}>
        <path d={"M9 6h11M9 12h11M9 18h11"} />
        <g fill={"currentColor"} stroke={"none"}>
          <circle cx={"4.5"} cy={"6"} r={"1.25"} />
          <circle cx={"4.5"} cy={"12"} r={"1.25"} />
          <circle cx={"4.5"} cy={"18"} r={"1.25"} />
        </g>
      </symbol>
      <symbol id="icon-undo" viewBox="0 0 24 24"><path d="m9 4-5 5 5 5M4 9h10a5 5 0 0 1 0 10h-3" /></symbol>
      <symbol id="icon-redo" viewBox="0 0 24 24"><path d="m15 4 5 5-5 5m5-5H10a5 5 0 0 0 0 10h3" /></symbol>
      <symbol id="icon-strike" viewBox="0 0 24 24"><path d="M17 6c-2-2-8-2-9 1-1 2 1 3 4 4s6 2 6 5c0 4-7 4-10 2M4 12h16" /></symbol>
      <symbol id="icon-numbered-list" viewBox="0 0 24 24"><path d="M11 7h9m-9 10h9M4.5 6 6 5v5m-1.5 0H7m-3 5c0-2 4-2 4 0 0 1-4 3-4 4h4" /></symbol>
      <symbol id="icon-checklist" viewBox="0 0 24 24"><path d="m3 6 2 2 3-4m3 3h9m-9 10h9" /><rect x="3" y="14" width="5" height="5" rx=".7" /></symbol>
      <symbol id="icon-quote" viewBox="0 0 24 24"><path d="M10 7H5v5h5v-2c0 4-2 6-4 7M19 7h-5v5h5v-2c0 4-2 6-4 7" /></symbol>
      <symbol id="icon-link" viewBox="0 0 24 24"><path d="m10 8 2-2a4 4 0 0 1 6 6l-2 2m-2 2-2 2a4 4 0 0 1-6-6l2-2m1 5 6-6" /></symbol>
      <symbol id="icon-pin" viewBox="0 0 24 24"><path d="m16 3 5 5-3 1-3 3v4l-2 2-7-7 2-2h4l3-3 1-3ZM10 14l-6 6" /></symbol>
      <symbol id="icon-copy" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></symbol>
      <symbol id="icon-code" viewBox="0 0 24 24"><path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-12-2 14" /></symbol>
      <symbol id="icon-format-source" viewBox="0 0 24 24"><path d="M4 5h16M11 10h9m-9 4h9M4 19h16M4 9l3 3-3 3" /></symbol>
      <symbol id="icon-code-block" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="1.5" /><path d="m9 9-3 3 3 3m6-6 3 3-3 3m-2-7-2 8" /></symbol>
      <symbol id="icon-table" viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="1" /><path d="M4 10h16M4 14h16M10 5v14m5-14v14" /></symbol>
      <symbol id="icon-row-add" viewBox="0 0 24 24"><rect x="3" y="5" width="12" height="14" rx="1" /><path d="M3 10h12M3 14h12M8 5v14m9-5h5m-2.5-2.5v5" /></symbol>
      <symbol id="icon-column-add" viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="12" rx="1" /><path d="M10 3v12m4-12v12M5 8h14m-7 11.5h5m-2.5-2.5v5" /></symbol>
      <symbol id="icon-row-remove" viewBox="0 0 24 24"><rect x="3" y="5" width="12" height="14" rx="1" /><path d="M3 10h12M3 14h12M8 5v14m9-5h5" /></symbol>
      <symbol id="icon-column-remove" viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="12" rx="1" /><path d="M10 3v12m4-12v12M5 8h14m-7 11.5h5" /></symbol>
      <symbol id={"icon-edit"} viewBox={"0 0 24 24"}><path d={"m4 16-.5 4.5L8 20 19 9l-4-4L4 16Zm9-9 4 4m-2-6 1.5-1.5a1.4 1.4 0 0 1 2 0l2 2a1.4 1.4 0 0 1 0 2L19 9"} /></symbol>
      <symbol id={"icon-download"} viewBox={"0 0 24 24"}><path d={"M12 4v10m-4-4 4 4 4-4M5 16v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3"} /></symbol>
      <symbol id={"icon-check"} viewBox={"0 0 24 24"}><path d={"m5 12 4 4 10-10"} /></symbol>
      <symbol id={"icon-restore"} viewBox={"0 0 24 24"}><path d={"M5 10a7.5 7.5 0 1 1 1.6 7.1M5 5v5h5"} /></symbol>
    </svg>
  );
}

// ボタンのアクセシブルな名前は文字または aria-label で指定する。
function ButtonIcon({ name }) {
  return <svg className="ui-icon" aria-hidden="true" focusable="false"><use href={"#icon-" + name} /></svg>;
}

// サイドバーの開閉ボタンとブランドをヘッダーの先頭にまとめる。
function Header({ sidebarOpen, onToggleSidebar }) {
  const sidebarAction = sidebarOpen ? t("サイドバーを閉じる") : t("サイドバーを開く");
  return (
    <header className={"site-header"}>
      <div className={"header-inner"}>
        <div className="header-brand">
          <Button variant="ghost" isIconOnly type="button" className="icon-button" id="sidebar-toggle"
            aria-label={sidebarAction} title={sidebarAction} aria-controls="library-sidebar"
            aria-expanded={sidebarOpen} onPress={onToggleSidebar}>
            <svg className="ui-icon" aria-hidden="true" focusable="false"><use href="#icon-sidebar" /></svg>
          </Button>
          <span className="brand" role="img" aria-label="MITAMA POKKE">
            <span className="brand-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: brandIcon }} />
            <span className="brand-divider" aria-hidden="true" />
            <span className="brand-wordmark" aria-hidden="true">
              <span>MITAMA</span>
              <span>POKKE</span>
            </span>
          </span>
        </div>
        <div className={"header-tools"} id={"header-tools"} hidden>
          <form id={"search"} className={"header-search"} role={"search"}>
            <label className={"visually-hidden"} htmlFor={"query"}>{t("本文を検索")}</label>
            <input id={"query"} type={"search"} placeholder={t("メモを検索")} maxLength={"120"} required />
            <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} id={"library-back"} hidden aria-label={t("検索を閉じる")} title={t("検索を閉じる")}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-close"} /></svg></Button>
            <Button variant="ghost" isIconOnly id={"search-button"} className={"icon-button"} type={"submit"} aria-label={t("検索")} title={t("検索")}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-search"} /></svg></Button>
          </form>
          <div className={"header-actions"}>
            <div className="header-import" id="header-import" hidden>
              <button type="button" className="icon-button" id="header-import-button" aria-label={t("取り込みの進捗")}
                aria-controls="header-import-status" aria-expanded="false">
                <span className="import-spinner" aria-hidden="true" />
              </button>
              <div className="sort-controls header-import-status" id="header-import-status" hidden />
            </div>
            <div className={"mode layout-controls"} role={"group"} aria-label={t("一覧の表示形式")}>
              <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} id={"library-cards"} aria-pressed={"true"} aria-label={t("カード")} title={t("カード")}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-cards"} /></svg></Button>
              <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} id={"library-list"} aria-pressed={"false"} aria-label={t("リスト")} title={t("リスト")}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-list"} /></svg></Button>
            </div>
            <details className={"sort-menu"} id={"sort-menu"}>
              <summary>
                {t("並べ替え")}
                <svg className={"ui-icon sort-chevron"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-chevron"} /></svg>
              </summary>
              <div className={"sort-controls"}>
                <div>
                  <label htmlFor={"library-sort"}>{t("項目")}</label>
                  <select id={"library-sort"}>
                    <option value={"updated"}>{t("更新日")}</option>
                    <option value={"similarity"} id={"sort-similarity"} hidden>{t("類似度")}</option>
                    <option value={"created"}>{t("作成日")}</option>
                    <option value={"name"}>{t("名前")}</option>
                    <option value={"label"}>{t("ラベル")}</option>
                    <option value={"type"}>{t("ファイルタイプ")}</option>
                    <option value={"size"}>{t("サイズ")}</option>
                  </select>
                </div>
                <div>
                  <label htmlFor={"library-direction"}>{t("順序")}</label>
                  <select id={"library-direction"}>
                    <option value={"desc"}>{t("降順")}</option>
                    <option value={"asc"}>{t("昇順")}</option>
                  </select>
                </div>
                <div id={"search-modes"} hidden>
                  <label htmlFor={"search-mode"}>{t("検索方式")}</label>
                  <select id={"search-mode"}>
                    <option value={"hybrid"}>{t("部分一致と意味検索")}</option>
                    <option value={"text"}>{t("部分一致")}</option>
                    <option value={"semantic"}>{t("意味検索")}</option>
                  </select>
                </div>
              </div>
            </details>
            <SettingsMenu />
          </div>
        </div>
        <span className={"environment"} id={"preview-label"} hidden>{t("ローカル検証")}</span>
        <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} id={"lock"} hidden aria-label={t("画面をロック")} title={t("画面をロック")}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-lock"} /></svg></Button>
      </div>
    </header>
  );
}

function Login() {
  return (
    <main id={"login"} hidden>
      <section className={"panel login-panel"} aria-labelledby={"login-heading"}>
        <h1 id={"login-heading"}>{t("ログイン")}</h1>
        <form id={"login-form"} method={"post"} autoComplete={"off"}>
          <label htmlFor={"web-token"}>{t("Webアクセストークン")}</label>
          <input id={"web-token"} type={"password"} required />
          <div className={"actions"}><Button variant="primary" className={"primary"} id={"login-button"} type={"submit"}>{t("ログイン")}</Button></div>
        </form>
        <p className={"status"} id={"login-status"} role={"status"}></p>
      </section>
    </main>
  );
}

// Androidから受け取った内容と保存結果を、ログイン後に表示する。
function ShareInbox() {
  return (
    <section id="share-inbox" className="panel share-inbox" aria-labelledby="share-inbox-title" tabIndex={-1} hidden>
      <h2 id="share-inbox-title">{t("共有された内容")}</h2>
      <div className="share-inbox-content" id="share-inbox-content" hidden>
        <p id="share-inbox-text" className="note-body" data-format="text" hidden />
        <ul id="share-inbox-files" hidden />
      </div>
      <p className="status" id="share-inbox-status" role="status" />
      <div className="row" id="share-inbox-actions" hidden>
        <Button variant="primary" className="primary" type="button" id="share-inbox-save">{t("保存")}</Button>
        <Button variant="ghost" type="button" id="share-inbox-cancel">{t("取り消す")}</Button>
      </div>
    </section>
  );
}

function LibraryWorkspace({ sidebarOpen }) {
  return (
    <div className="library-shell" data-sidebar={sidebarOpen ? "open" : "closed"}>
      <aside className="library-nav" id="library-sidebar" hidden={!sidebarOpen}>
        <nav aria-label={t("資料の表示範囲")}>
          <Button variant="ghost" type={"button"} className={"icon-label"} id={"library-all"} aria-current={"page"}>
            <svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-notes"} /></svg>
            <span>{t("すべての資料")}</span>
          </Button>
          <h2 className={"icon-label"}>
            <svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-tag"} /></svg>
            <span>{t("ラベル")}</span>
          </h2>
          <div className={"label-nav"} id={"library-labels"}></div>
          <Button variant="ghost" type={"button"} className={"icon-label"} id={"library-trash"}>
            <svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-trash"} /></svg>
            <span>{t("ゴミ箱")}</span>
          </Button>
        </nav>
      </aside>
      <section className={"library-main"} id={"library-board"} aria-labelledby={"library-title"}>
        <h1 className={"visually-hidden"} id={"library-title"}>{t("すべての資料")}</h1>
        <div className={"board-compose"} id={"board-compose"}>
          <Button variant="primary" type={"button"} className={"primary icon-label"} id={"open-register"}>
            <svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-plus"} /></svg>
            {t("新規登録")}
          </Button>
        </div>
        <p className="status board-status" id="library-drop-status" role="status" />
        <div id={"library-search"} hidden>
          <p className={"status board-status"} id={"search-status"} role={"status"}></p>
          <ul className={"result-list library-items"} id={"results"} data-layout={"cards"} aria-label={t("検索結果")}></ul>
        </div>
        <div id={"library-browser"}>
          <div className="board-compose" id="trash-actions" hidden>
            <Button variant="ghost" type="button" className="icon-label" id="empty-trash" aria-haspopup="dialog">
              <ButtonIcon name="trash" />{t("ゴミ箱を空にする")}
            </Button>
          </div>
          <p className={"status board-status"} id={"library-status"} role={"status"}></p>
          <ul className={"result-list library-items"} id={"library-items"} data-layout={"cards"} aria-label={t("資料")}></ul>
          <Button variant="ghost" type={"button"} id={"library-more"} hidden>{t("さらに表示")}</Button>
        </div>
      </section>
    </div>
  );
}

// 一覧に落としたファイルを、登録前に名前で確認できるようにする。
function LibraryDropConfirmationDialog() {
  return (
    <dialog className="panel library-drop-confirm" id="library-drop-confirm" aria-labelledby="library-drop-heading"
      aria-describedby="library-drop-description">
      <h2 id="library-drop-heading">{t("ファイルを登録しますか？")}</h2>
      <p id="library-drop-description">{t("ファイルは1つずつ個別に登録します。")}</p>
      <ul id="library-drop-files" aria-label={t("登録するファイル")} />
      <form method="dialog" className="row library-drop-confirm-actions">
        <button type="submit" data-modal-close="" autoFocus>{t("取り消す")}</button>
        <button type="button" className="primary" id="confirm-library-drop">{t("登録する")}</button>
      </form>
    </dialog>
  );
}

// ゴミ箱の全件削除は、復元できないことを確認してから実行する。
function TrashConfirmationDialog() {
  return (
    <dialog className="panel trash-confirm" id="trash-confirm" aria-labelledby="trash-confirm-heading"
      aria-describedby="trash-confirm-description">
      <h2 id="trash-confirm-heading">{t("ゴミ箱を空にしますか？")}</h2>
      <p id="trash-confirm-description">{t("ゴミ箱のすべての項目を完全に削除します。削除した項目は復元できません。")}</p>
      <p className="status" id="trash-confirm-status" role="status" />
      <form method="dialog" className="row trash-confirm-actions">
        <button type="submit" id="cancel-empty-trash" data-modal-close="" autoFocus>{t("取り消す")}</button>
        <button type="button" className="primary" id="confirm-empty-trash">{t("完全に削除")}</button>
      </form>
    </dialog>
  );
}

// 設定は並べ替えと同じく起点の下に表示する。
function SettingsMenu() {
  return (
    <details className="settings-dropdown" id="settings-dropdown">
      <summary className="icon-button" id="open-settings" aria-label={t("設定")} title={t("設定")}><ButtonIcon name="settings" /></summary>
      <div className="settings-menu">
        <label className="settings-menu-item" htmlFor="workspace-language">
          <span>{t("表示言語")}</span>
          <select id="workspace-language" defaultValue={document.documentElement.lang} onChange={changeLanguage}>
            {Object.entries(languages).map(([locale, name]) => <option key={locale} value={locale} lang={locale}>{name}</option>)}
          </select>
        </label>
        <Button variant="ghost" type="button" className="settings-menu-item icon-label" id="open-import">
          <ButtonIcon name="import" /><span>{t("インポート")}</span><ButtonIcon name="chevron" />
        </Button>
        <details className="settings-index">
          <summary className="settings-menu-item"><ButtonIcon name="search" /><span>{t("検索索引")}</span><ButtonIcon name="chevron" /></summary>
          <Button variant="ghost" type="button" className="icon-label" id="reindex-library">
            <ButtonIcon name="search" /> {t("作成・再試行")}
          </Button>
          <p className="hint">{t("意味検索が有効な場合は、索引化する資料をWorkers AIに送ります。")}</p>
          <p className="status" id="reindex-library-status" role="status" />
        </details>
      </div>
    </details>
  );
}

// 現在のURLを保ち、次のページ表示や認証画面でも選択した言語を使う。
function changeLanguage(event) {
  const locale = supportedLocale(event.currentTarget.value);
  if (!locale || locale === document.documentElement.lang) return;
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = localeCookie + "=" + locale + "; Path=/; Max-Age=31536000; SameSite=Lax" + secure;
  location.reload();
}

// 公式アイコンを表示するサービスと、それぞれの対応形式。
const importServices = [
  ["google-keep", "Google Keep", "ZIP"],
  ["evernote", "Evernote", "ENEX"],
  ["notion", "Notion", "ZIP"],
  ["apple-notes", "Apple Notes", "ZIP / MD / PDF"],
  ["onenote", "OneNote", "ZIP / ONE"],
];

// インポートを選んだ後だけ専用の作業画面を開く。
function ImportDialog() {
  return (
    <dialog className="panel" id="import-dialog" aria-labelledby="import-heading">
      <div className="dialog-heading import-heading">
        <h2 id="import-heading">{t("インポート")}</h2>
        <form method="dialog">
          <Button variant="ghost" isIconOnly className="icon-button" type="submit" id="close-import"
            aria-label={t("閉じる")} title={t("閉じる")} data-modal-close="">
            <ButtonIcon name="close" />
          </Button>
        </form>
      </div>
      <div>
        <form id="import-form" className="import-form">
          <section className="import-support" aria-labelledby="import-support-heading">
            <h3 id="import-support-heading">{t("対応ファイル形式")}</h3>
            <ul className="import-formats" aria-labelledby="import-support-heading">
              {importServices.map(([key, name, formats]) => (
                <li key={key}>
                  <img src={`/import-icons/${key}.png`} alt="" width="34" height="34" />
                  <span className="import-service-name">{name}</span>
                  <span>{formats}</span>
                </li>
              ))}
            </ul>
          </section>
          <input id="import-file" type="file" accept=".zip,.enex,.md,.markdown,.pdf,.one" hidden />
          <div className="import-controls">
            <span id="import-file-name" className="import-file-name" role="status" />
            <div className="row import-actions">
              <Button variant="ghost" type="button" className="icon-label" id="import-choose">
                <ButtonIcon name="file" /> {t("ファイルを選ぶ")}
              </Button>
              <Button variant="ghost" type="button" className="icon-label" id="import-pause" hidden>
                <ButtonIcon name="pause" /> {t("一時停止")}
              </Button>
              <button type="submit" className="primary icon-label" id="import-upload" disabled>
                <ButtonIcon name="import" /> {t("取り込む")}
              </button>
            </div>
          </div>
        </form>
        <div className="import-progress" id="import-progress" hidden>
          <div className="import-spinner" id="import-spinner" role="progressbar" aria-labelledby="import-stage" aria-valuemin="0" aria-valuemax="100">
            <span id="import-progress-value" aria-hidden="true" />
          </div>
          <div>
            <p id="import-stage" role="status" />
            <p className="hint" id="import-progress-detail" />
            <p className="hint" id="import-elapsed" />
          </div>
        </div>
        <p className="status" id="import-status" role="status" />
        <ul className="result-list" id="import-jobs" aria-label={t("取り込み履歴")} />
      </div>
    </dialog>
  );
}

function NoteDialog() {
  return (
    <dialog className={"panel note-dialog"} id={"document-dialog"} aria-labelledby={"document-title"}>
      <div className={"note-sheet"}>
        <h2 className={"visually-hidden"} id={"document-title"}>{t("メモ")}</h2>
        <div className="note-fields">
          <div className="mode document-create-tabs" id="document-create-tabs" role="group" aria-label={t("登録する資料の種類")} hidden>
            <Button variant="ghost" id="text-mode" type="button" className="icon-label" aria-pressed="true">
              <ButtonIcon name="notes" /> {t("メモ")}
            </Button>
            <Button variant="ghost" id="file-mode" type="button" className="icon-label" aria-pressed="false">
              <ButtonIcon name="file" /> {t("ファイル")}
            </Button>
          </div>
          <div id="file-fields" className="file-box" hidden>
            <label className="registration-file-picker">
              <input id="file" className="visually-hidden" type="file" multiple />
              {t("ファイルを選択")}
            </label>
            <span className="hint">{t("またはここにドロップ")}</span>
            <details id="note-images" className="import-detail" hidden>
              <summary><span className="icon-label"><ButtonIcon name="paperclip" /> {t("画像を添付")}</span></summary>
              <div className="field">
                <label htmlFor="image-files">{t("画像ファイル")}</label>
                <input id="image-files" type="file" accept="image/png,image/jpeg,image/webp" multiple />
              </div>
              <div className="field">
                <label htmlFor="image-folder">{t("画像フォルダー")}</label>
                <input id="image-folder" type="file" webkitdirectory="" multiple />
              </div>
            </details>
          </div>
          <NoteFormatSelect id="plain-note-format" quick hidden />
          <div id="document-body" className="document-body note-body" role="textbox" aria-multiline="true" aria-label={t("メモ本文")} />
          <RichNoteEditor />
          <div className="field" id="document-label-field" hidden>
            <LabelAutocomplete id="document-labels" />
          </div>
          <div className="shared-note-source" id="document-shared-source" hidden>
            <strong id="document-shared-source-label" />
            <p className="hint" id="document-shared-source-value" />
          </div>
          <p className="status" id="document-status" role="status" />
          <p className="status" id="document-index-status" role="status" />
        </div>
        <div id="document-attachment-drop" className="attachment-drop-area" hidden>
          <p id="document-attachment-drop-hint" className="attachment-drop-hint" hidden>{t("ここにファイルをドロップ")}</p>
          <ul id="document-attachments" className="attachment-gallery" aria-label={t("添付ファイル")} hidden />
        </div>
      </div>
      <CloseConfirmation prefix="note" />
      <footer className={"note-footer"}>
        <button type="button" className="icon-button" id="retry" aria-label={t("索引化を再試行")} title={t("索引化を再試行")} hidden>
          <ButtonIcon name="restore" />
        </button>
        <div className={"note-actions"}>
          <button type="button" className="icon-button" id="note-parent"
            aria-label={t("参照元のメモ")} title={t("参照元のメモ")} aria-haspopup="dialog" hidden>
            <ButtonIcon name="notes" />
          </button>
          <button type="button" className="icon-button" id="note-pin" aria-label={t("ピン留め")}
            title={t("ピン留め")} aria-pressed={false} hidden>
            <ButtonIcon name="pin" />
          </button>
          <button type="button" className="icon-button" id="note-copy-content" aria-label={t("コンテンツコピー")}
            title={t("コンテンツコピー")} hidden>
            <ButtonIcon name="copy" />
          </button>
          <button type="button" className="icon-button" id="note-copy-link"
            aria-label={t("リンクをコピー")} title={t("リンクをコピー")} hidden>
            <ButtonIcon name="link" />
          </button>
          <button type="button" className="icon-button" id="note-information" aria-label={t("インフォメーション")} title={t("インフォメーション")}
            aria-haspopup="dialog" aria-controls="document-information-dialog" hidden>
            <ButtonIcon name="info" />
          </button>
          <a className="download icon-button" id="note-download" aria-label={t("原本をダウンロード")} title={t("原本をダウンロード")} hidden>
            <ButtonIcon name="download" />
          </a>
          <button type="button" className="icon-button" id="document-draft-download" aria-label={t("原本をダウンロード")} title={t("原本をダウンロード")} hidden>
            <ButtonIcon name="download" />
          </button>
          <button type="button" className="icon-button" id="note-trash" aria-label={t("ゴミ箱に移動")} title={t("ゴミ箱に移動")} hidden>
            <ButtonIcon name="trash" />
          </button>
          <button type="button" className="primary icon-button" id="document-save"
            aria-label={t("保存")} title={t("保存")} hidden>
            <ButtonIcon name="check" />
          </button>
          <button type="button" className="icon-button" id="document-close" data-modal-close=""
            aria-label={t("閉じる")} title={t("閉じる")}>
            <ButtonIcon name="close" />
          </button>
        </div>
      </footer>
    </dialog>
  );
}

// 編集欄と操作メニューで同じ形式の選択肢を表示する。
function NoteFormatSelect({ id, quick = false, hidden }) {
  return (
    <select id={id} className={quick ? "note-quick-format" : undefined} aria-label={quick ? t("本文の形式") : undefined} data-note-format="" hidden={hidden}>
      <option value="text">{t("プレーンテキスト")}</option>
      <option value="markdown">Markdown</option>
      <option value="html">HTML</option>
    </select>
  );
}

// MarkdownとHTMLで同じ書式ツールとソース切り替えを使用する。
function RichNoteEditor() {
  const commands = [
    ["toggleBold", "bold", t("太字")], ["toggleItalic", "italic", t("斜体")], ["toggleStrike", "strike", t("取り消し線")],
    ["toggleBulletList", "bullets", t("箇条書き")], ["toggleOrderedList", "numbered-list", t("番号付きリスト")],
    ["toggleTaskList", "checklist", t("チェックリスト")], ["toggleBlockquote", "quote", t("引用")], ["link", "link", t("リンク")],
    ["toggleCode", "code", t("行内コード")], ["toggleCodeBlock", "code-block", t("コードブロック")],
  ];
  const tableCommands = [
    ["table", "table", t("表を挿入")], ["addRowAfter", "row-add", t("行を追加")], ["addColumnAfter", "column-add", t("列を追加")],
    ["deleteRow", "row-remove", t("行を削除")], ["deleteColumn", "column-remove", t("列を削除")], ["deleteTable", "trash", t("表を削除")],
  ];
  return (
    <div id="document-rich-editor" className="note-rich-editor" hidden>
      <div className="note-rich-controls" data-rich-controls="">
        <NoteFormatSelect id="rich-note-format" quick />
        <select className="note-quick-format" data-rich-heading="" aria-label={t("段落の書式")}>
          <option value="" hidden>{t("書式")}</option>
          <option value="0">{t("本文")}</option>
          {[1, 2, 3, 4, 5, 6].map(level => (
            <option key={level} value={level}>{t("見出し{level}", { level })}</option>
          ))}
        </select>
        <div className="note-rich-toolbar" data-rich-toolbar="" role="group" aria-label={t("書式")}>
          {commands.map(([command, icon, label]) => command === "link" ? (
            <button key={command} type="button" className="icon-button" data-rich-menu-trigger="" popoverTarget="note-link-menu" aria-label={label} title={label}>
              <ButtonIcon name={icon} />
            </button>
          ) : (
            <button key={command} type="button" className="icon-button" data-rich-command={command} aria-label={label} title={label}>
              <ButtonIcon name={icon} />
            </button>
          ))}
          <div id="note-link-menu" className="note-rich-format-menu note-rich-link-menu" popover="auto" role="group" aria-label={t("リンクを編集")}>
            <form noValidate>
              <label htmlFor="note-link-url">{t("リンク先")}</label>
              <input id="note-link-url" type="text" inputMode="url" autoComplete="off" spellCheck={false} aria-describedby="note-link-error" />
              <p id="note-link-error" className="note-rich-link-error" role="status" />
              <div className="note-rich-link-actions">
                <button type="button" className="icon-label" data-rich-remove-link=""><ButtonIcon name="close" /> {t("解除")}</button>
                <button type="submit" className="icon-label"><ButtonIcon name="check" /> {t("適用")}</button>
              </div>
            </form>
          </div>
          <button type="button" className="icon-button" data-rich-menu-trigger="" popoverTarget="note-table-menu" aria-label={t("表")} title={t("表")}>
            <ButtonIcon name="table" />
          </button>
          <div id="note-table-menu" className="note-rich-format-menu" popover="auto" role="group" aria-label={t("表の操作")}>
            {tableCommands.map(([command, icon, label]) => (
              <button key={command} type="button" className="icon-label" data-rich-command={command}>
                <ButtonIcon name={icon} /> {label}
              </button>
            ))}
          </div>
          <div className="note-rich-history" role="group" aria-label={t("編集履歴")}>
            <button type="button" className="icon-button" data-rich-command="undo" aria-label={t("元に戻す")} title={t("元に戻す")}>
              <ButtonIcon name="undo" />
            </button>
            <button type="button" className="icon-button" data-rich-command="redo" aria-label={t("やり直す")} title={t("やり直す")}>
              <ButtonIcon name="redo" />
            </button>
          </div>
        </div>
        <div className="note-rich-modes" role="group" aria-label={t("編集表示")}>
          <button type="button" className="icon-button" data-rich-format-source="" aria-label={t("ソースを整形")} title={t("ソースを整形")} hidden>
            <ButtonIcon name="format-source" />
          </button>
          <button type="button" className="icon-button" data-rich-mode="visual" aria-pressed="true" aria-label={t("見たまま編集")} title={t("見たまま編集")}>
            <ButtonIcon name="edit" />
          </button>
          <button type="button" className="icon-button" data-rich-mode="code" aria-pressed="false" aria-label={t("コード編集")} title={t("コード編集")}>
            <ButtonIcon name="code" />
          </button>
        </div>
      </div>
      <p className="note-rich-notice" data-rich-notice="" role="status" hidden>{t("この本文にはコードで扱う要素が含まれます。編集には「コード」を使ってください。")}</p>
      <div className="note-rich-surface note-rich-visual" data-rich-visual=""/>
      <div className="note-rich-surface note-rich-code" data-rich-code="" hidden/>
    </div>
  );
}

// 添付プレビューの前後操作は縦中央、閉じる操作は右上に置く。
function AttachmentPreviewDialog() {
  return (
    <dialog id="attachment-preview" className="attachment-preview" aria-labelledby="attachment-preview-name">
      <div className="attachment-preview-content">
        <div className="attachment-preview-frame">
          <div id="attachment-preview-stage" className="attachment-preview-stage" tabIndex={-1} />
          <a id="attachment-preview-external" className="attachment-preview-external" target="_blank" rel="noopener"
            aria-label={t("PDFを新しいタブで開く")} title={t("PDFを新しいタブで開く")} hidden>
            <span className="attachment-preview-control"><ButtonIcon name="open-tab" /></span>
          </a>
          <button id="attachment-preview-prev" type="button"
            className="attachment-preview-control attachment-preview-prev" aria-label={t("前へ")} title={t("前へ")}>
            <ButtonIcon name="previous" />
          </button>
          <button id="attachment-preview-next" type="button"
            className="attachment-preview-control attachment-preview-next" aria-label={t("次へ")} title={t("次へ")}>
            <ButtonIcon name="next" />
          </button>
          <div className="attachment-preview-actions">
            <button id="attachment-preview-close" type="button" className="attachment-preview-control" data-modal-close=""
              aria-label={t("プレビューを閉じる")} title={t("プレビューを閉じる")}>
              <ButtonIcon name="close" />
            </button>
            <a id="attachment-preview-download" className="attachment-preview-control"
              aria-label={t("原本をダウンロード")} title={t("原本をダウンロード")} hidden>
              <ButtonIcon name="download" />
            </a>
          </div>
          <div className="attachment-playback-speed-control" hidden>
            <select className="attachment-playback-speed" aria-label={t("再生速度")} title={t("再生速度")} defaultValue="1">
              <option value="0.5">0.5×</option>
              <option value="0.75">0.75×</option>
              <option value="1">1×</option>
              <option value="1.25">1.25×</option>
              <option value="1.5">1.5×</option>
              <option value="2">2×</option>
            </select>
          </div>
          <AttachmentPlaybackControls />
        </div>
        <AttachmentPlaybackSeek />
        <div className="attachment-preview-caption">
          <div id="attachment-preview-name" aria-live="polite" />
        </div>
      </div>
    </dialog>
  );
}

// メモとファイル詳細で、未保存の変更を破棄するときの確認を共用する。
function CloseConfirmation({ prefix }) {
  return (
    <dialog className="note-close-confirmation" id={`${prefix}-close-confirmation`} aria-labelledby={`${prefix}-close-title`}>
      <p id={`${prefix}-close-title`}>{t("保存せずに閉じますか？")}</p>
      <div className="row">
        <Button variant="ghost" type="button" id={`${prefix}-keep-editing`} data-modal-close="">{t("編集に戻る")}</Button>
        <Button variant="ghost" type="button" id={`${prefix}-discard`}>{t("閉じる")}</Button>
      </div>
    </dialog>
  );
}

// 添付画面を残したまま、既存のプレビューやメモを手前に表示できるようにする。
function AttachmentDetailDialog() {
  return (
    <dialog id="attachment-detail" className="panel note-dialog" aria-label={t("添付ファイル")}>
      <div className="note-sheet">
        <div id="attachment-detail-body" className="document-body" />
        <div id="attachment-detail-label-field" className="field attachment-detail-label-field" hidden>
          <LabelAutocomplete id="attachment-detail-labels" />
        </div>
        <p id="attachment-detail-status" className="status" role="status" />
        <p id="attachment-detail-index-status" className="status" role="status" />
      </div>
      <CloseConfirmation prefix="attachment-detail" />
      <footer className="note-footer">
        <button id="attachment-detail-retry" type="button" className="icon-button" aria-label={t("索引化を再試行")} hidden>
          <ButtonIcon name="restore" />
        </button>
        <div className="note-actions">
          <button id="attachment-detail-add-note" type="button" className="icon-button" aria-label={t("メモを追加")}
            title={t("メモを追加")} aria-haspopup="dialog" hidden>
            <ButtonIcon name="file-text" />
          </button>
          <button id="attachment-detail-parent" type="button" className="icon-button" aria-label={t("参照元のメモ")}
            title={t("参照元のメモ")} aria-controls="attachment-detail-parents" hidden>
            <ButtonIcon name="notes" />
          </button>
          <button id="attachment-detail-information" type="button" className="icon-button" aria-label={t("インフォメーション")}
            title={t("インフォメーション")} aria-haspopup="dialog" hidden>
            <ButtonIcon name="info" />
          </button>
          <a id="attachment-detail-download" className="download icon-button" aria-label={t("原本をダウンロード")}
            title={t("原本をダウンロード")} hidden>
            <ButtonIcon name="download" />
          </a>
          <button id="attachment-detail-trash" type="button" className="icon-button" aria-label={t("ゴミ箱に移動")} hidden>
            <ButtonIcon name="trash" />
          </button>
          <button id="attachment-detail-save" type="button" className="primary icon-button" aria-label={t("保存")}
            title={t("保存")} hidden disabled>
            <ButtonIcon name="check" />
          </button>
          <button id="attachment-detail-close" type="button" className="icon-button" aria-label={t("閉じる")}
            title={t("閉じる")} data-modal-close="" autoFocus>
            <ButtonIcon name="close" />
          </button>
        </div>
        <ul id="attachment-detail-parents" className="parent-notes-list result-list" aria-label={t("参照元のメモ")} hidden />
      </footer>
    </dialog>
  );
}

// 参照元が複数ある場合だけ、開くメモを選べるようにする。
function ParentNotesDialog() {
  return (
    <dialog className="panel document-information-dialog" id="parent-notes-dialog" aria-labelledby="parent-notes-heading">
      <div className="dialog-heading">
        <h2 id="parent-notes-heading">{t("参照元のメモ")}</h2>
        <form method="dialog">
          <button className="icon-button" aria-label={t("閉じる")} title={t("閉じる")} data-modal-close=""><ButtonIcon name="close" /></button>
        </form>
      </div>
      <ul className="parent-notes-list result-list" id="parent-notes-list" />
    </dialog>
  );
}

// 音声と動画で、縦中央の再生・一時停止をはさんで前後のスキップを置く。
function AttachmentPlaybackControls() {
  return (
    <div className="attachment-playback" role="group" aria-label={t("再生とスキップ")} hidden>
      {[-10, 0, 10, -30, 30].map((seconds) => {
        if (seconds === 0) {
          return (
            <button type="button" key={seconds} className="attachment-preview-control attachment-playback-toggle" aria-label={t("再生")} title={t("再生")}>
              <ButtonIcon name="play" /><ButtonIcon name="pause" />
            </button>
          );
        }
        const label = t(seconds < 0 ? "{seconds}秒戻す" : "{seconds}秒進む", { seconds: Math.abs(seconds) });
        const icon = `${seconds < 0 ? "replay" : "forward"}_${Math.abs(seconds)}`;
        return (
          <button type="button" key={seconds} className="attachment-preview-control" data-skip-seconds={seconds}
            aria-label={label} title={label} disabled>
            <ButtonIcon name={icon} />
          </button>
        );
      })}
    </div>
  );
}

// 再生位置と音量の操作はファイル名の帯とは別に置く。
function AttachmentPlaybackSeek() {
  return (
    <div className="attachment-playback-bar" role="group" aria-label={t("再生位置と音量")} hidden>
      <span className="attachment-playback-time" />
      <input className="attachment-playback-seek" type="range" min="0" step="any" aria-label={t("再生位置")} />
      <span className="attachment-playback-remaining" />
      <button type="button" className="attachment-playback-mute" aria-label={t("ミュート")} title={t("ミュート")}>
        <ButtonIcon name="volume" /><ButtonIcon name="mute" />
      </button>
      <input className="attachment-playback-volume" type="range" min="0" max="1" step=".01" aria-label={t("音量")} />
      <button type="button" className="attachment-playback-fullscreen" aria-label={t("全画面切り替え")} title={t("全画面切り替え")}>
        <ButtonIcon name="fullscreen" />
      </button>
    </div>
  );
}

// ファイル情報を操作メニューから独立したダイアログに表示する。
function DocumentInformationDialog() {
  return (
    <dialog className="panel document-information-dialog" id="document-information-dialog" aria-labelledby="document-information-title">
      <div className="dialog-heading">
        <h2 id="document-information-title">{t("インフォメーション")}</h2>
        <form method="dialog">
          <button type="submit" className="icon-button" aria-label={t("閉じる")} title={t("閉じる")} data-modal-close="">
            <ButtonIcon name="close" />
          </button>
        </form>
      </div>
      <dl id="document-meta" />
      <section className="document-generated-text" id="document-generated-text" hidden>
        <h3>{t("検索用の説明文")}</h3>
        <div className="document-generated-content" />
      </section>
      <table className="document-search-details" id="document-search-details" hidden>
        <thead>
          <tr>
            <th scope="col">{t("類似度")}</th>
            <th scope="col">{t("部分一致")}</th>
          </tr>
        </thead>
        <tbody />
      </table>
      <div id="document-information-source" />
      <p className="status" id="document-information-status" role="status" />
    </dialog>
  );
}

// 一覧と検索結果の資料に対する操作を表示する。
function DocumentMenu() {
  return (
    <div className="note-menu-panel" id="document-menu" popover="auto" role="group" aria-label={t("メニュー")}>
      <Button variant="ghost" type="button" className="icon-label" id="document-copy-link" hidden>
        <ButtonIcon name="link" /> {t("リンクをコピー")}
      </Button>
      <Button variant="ghost" type="button" className="icon-label" id="document-information"
        aria-haspopup="dialog" aria-controls="document-information-dialog">
        <ButtonIcon name="info" /> {t("インフォメーション")}
      </Button>
      <a className="download icon-label" id="document-download" hidden>
        <ButtonIcon name="download" /> {t("原本をダウンロード")}
      </a>
      <Button variant="ghost" type="button" className="icon-label" id="document-trash" hidden />
      <p className="status" id="document-menu-status" role="status" />
    </div>
  );
}

createRoot(document.getElementById("web-root")).render(<App />);
