import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { Button } from "@heroui/react";
import { startWorkspace } from "./workspace.js";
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
        <LibraryWorkspace sidebarOpen={sidebarOpen} />
        <SettingsDialog />
        <NoteDialog />
        <AttachmentPreviewDialog />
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
      <symbol id={"icon-heading"} viewBox={"0 0 24 24"}><path d={"M5 5v14M15 5v14M5 12h10m3 1 2-1v7m-2 0h4"} /></symbol>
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
  const sidebarAction = sidebarOpen ? "サイドバーを閉じる" : "サイドバーを開く";
  return (
    <header className={"site-header"}>
      <div className={"header-inner"}>
        <div className="header-brand">
          <Button variant="ghost" isIconOnly type="button" className="icon-button" id="sidebar-toggle"
            aria-label={sidebarAction} title={sidebarAction} aria-controls="library-sidebar"
            aria-expanded={sidebarOpen} onPress={onToggleSidebar}>
            <svg className="ui-icon" aria-hidden="true" focusable="false"><use href="#icon-sidebar" /></svg>
          </Button>
          <span className="brand" role="img" aria-label="MitamaPokke">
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
            <label className={"visually-hidden"} htmlFor={"query"}>{"本文を検索"}</label>
            <input id={"query"} type={"search"} placeholder={"メモを検索"} maxLength={"120"} required />
            <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} id={"library-back"} hidden aria-label={"検索を閉じる"} title={"検索を閉じる"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-close"} /></svg></Button>
            <Button variant="ghost" isIconOnly id={"search-button"} className={"icon-button"} type={"submit"} aria-label={"検索"} title={"検索"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-search"} /></svg></Button>
          </form>
          <div className={"header-actions"}>
            <div className={"mode layout-controls"} role={"group"} aria-label={"一覧の表示形式"}>
              <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} id={"library-cards"} aria-pressed={"true"} aria-label={"カード"} title={"カード"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-cards"} /></svg></Button>
              <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} id={"library-list"} aria-pressed={"false"} aria-label={"リスト"} title={"リスト"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-list"} /></svg></Button>
            </div>
            <details className={"sort-menu"} id={"sort-menu"}>
              <summary>
                {"並べ替え"}
                <svg className={"ui-icon sort-chevron"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-chevron"} /></svg>
              </summary>
              <div className={"sort-controls"}>
                <div>
                  <label htmlFor={"library-sort"}>{"項目"}</label>
                  <select id={"library-sort"}>
                    <option value={"updated"}>{"更新日"}</option>
                    <option value={"created"}>{"作成日"}</option>
                    <option value={"name"}>{"名前"}</option>
                    <option value={"label"}>{"ラベル"}</option>
                    <option value={"type"}>{"ファイルタイプ"}</option>
                    <option value={"size"}>{"サイズ"}</option>
                  </select>
                </div>
                <div>
                  <label htmlFor={"library-direction"}>{"順序"}</label>
                  <select id={"library-direction"}>
                    <option value={"desc"}>{"降順"}</option>
                    <option value={"asc"}>{"昇順"}</option>
                  </select>
                </div>
                <div id={"search-modes"} hidden>
                  <label htmlFor={"search-mode"}>{"検索方式"}</label>
                  <select id={"search-mode"}>
                    <option value={"hybrid"}>{"部分一致と意味検索"}</option>
                    <option value={"text"}>{"部分一致"}</option>
                    <option value={"semantic"}>{"意味検索"}</option>
                  </select>
                </div>
              </div>
            </details>
            <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} id={"open-settings"} aria-label={"設定"} title={"設定"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-settings"} /></svg></Button>
          </div>
        </div>
        <span className={"environment"} id={"preview-label"} hidden>{"ローカル検証"}</span>
        <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} id={"lock"} hidden aria-label={"画面をロック"} title={"画面をロック"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-lock"} /></svg></Button>
      </div>
    </header>
  );
}

function Login() {
  return (
    <main id={"login"} hidden>
      <section className={"panel login-panel"} aria-labelledby={"login-heading"}>
        <h1 id={"login-heading"}>{"ログイン"}</h1>
        <form id={"login-form"} method={"post"} autoComplete={"off"}>
          <label htmlFor={"web-token"}>{"Webアクセストークン"}</label>
          <input id={"web-token"} type={"password"} required />
          <div className={"actions"}><Button variant="primary" className={"primary"} id={"login-button"} type={"submit"}>{"ログイン"}</Button></div>
        </form>
        <p className={"status"} id={"login-status"} role={"status"}></p>
      </section>
    </main>
  );
}

function LibraryWorkspace({ sidebarOpen }) {
  return (
    <div className="library-shell" data-sidebar={sidebarOpen ? "open" : "closed"}>
      <aside className="library-nav" id="library-sidebar" hidden={!sidebarOpen}>
        <nav aria-label={"資料の表示範囲"}>
          <Button variant="ghost" type={"button"} className={"icon-label"} id={"library-all"} aria-current={"page"}>
            <svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-notes"} /></svg>
            <span>すべての資料</span>
          </Button>
          <h2 className={"icon-label"}>
            <svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-tag"} /></svg>
            <span>ラベル</span>
          </h2>
          <div className={"label-nav"} id={"library-labels"}></div>
          <Button variant="ghost" type={"button"} className={"icon-label"} id={"library-trash"}>
            <svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-trash"} /></svg>
            <span>ゴミ箱</span>
          </Button>
        </nav>
      </aside>
      <section className={"library-main"} id={"library-board"} aria-labelledby={"library-title"}>
        <h1 className={"visually-hidden"} id={"library-title"}>{"すべての資料"}</h1>
        <div className={"board-compose"} id={"board-compose"}>
          <Button variant="primary" type={"button"} className={"primary icon-label"} id={"open-register"}>
            <svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-plus"} /></svg>
            {"新規登録"}
          </Button>
        </div>
        <div id={"library-search"} hidden>
          <p className={"status board-status"} id={"search-status"} role={"status"}></p>
          <ul className={"result-list library-items"} id={"results"} data-layout={"cards"} aria-label={"検索結果"}></ul>
        </div>
        <div id={"library-browser"}>
          <p className={"status board-status"} id={"library-status"} role={"status"}></p>
          <ul className={"result-list library-items"} id={"library-items"} data-layout={"cards"} aria-label={"資料"}></ul>
          <Button variant="ghost" type={"button"} id={"library-more"} hidden>{"さらに表示"}</Button>
        </div>
      </section>
    </div>
  );
}

function SettingsDialog() {
  return (
    <dialog className={"panel"} id={"settings-dialog"} aria-labelledby={"settings-heading"}>
      <div className={"dialog-heading"}>
        <h2 id={"settings-heading"}>{"設定"}</h2>
        <form method={"dialog"}><button>{"閉じる"}</button></form>
      </div>
      <h2 className={"panel-heading"} id={"import-heading"}>{"ノートを取り込む"}</h2>
      <form id={"import-form"}>
        <div className={"field"}>
          <label htmlFor={"import-source"}>{"移行元"}</label>
          <select id={"import-source"}>
            <option value={"auto"}>{"ZIPの中身から自動判定"}</option>
            <option value={"google-keep"}>{"Google Keep"}</option>
            <option value={"evernote"}>{"Evernote"}</option>
            <option value={"notion"}>{"Notion"}</option>
            <option value={"apple-notes"}>{"Apple Notes"}</option>
            <option value={"onenote"}>{"OneNote"}</option>
          </select>
        </div>
        <label htmlFor={"import-file"} id={"import-file-label"}>{"エクスポートZIP"}</label>
        <input id={"import-file"} type={"file"} accept={".zip,application/zip"} required />
        <p className={"hint"}>{"ZIPを選ぶと、内容を確認して取り込みます。自動判定できない場合は履歴で移行元を選べます。"}</p>
        <div className={"row actions"}>
          <Button variant="primary" type={"submit"} className={"primary"} id={"import-upload"}>{"保存して取り込む"}</Button>
          <Button variant="ghost" type={"button"} id={"import-pause"} hidden>{"一時停止"}</Button>
        </div>
      </form>
      <p className={"status"} id={"import-status"} role={"status"}></p>
      <ul className={"result-list"} id={"import-jobs"} aria-label={"取り込み履歴"}></ul>
    </dialog>
  );
}

function NoteDialog() {
  return (
    <dialog className={"panel note-dialog"} id={"document-dialog"} aria-labelledby={"document-title"}>
      <h2 className={"visually-hidden"} id={"document-title"}>{"メモ"}</h2>
      <div className={"note-sheet"}>
        <div className="mode document-create-tabs" id="document-create-tabs" role="group" aria-label="登録する資料の種類" hidden>
          <Button variant="ghost" id="text-mode" type="button" className="icon-label" aria-pressed="true">
            <ButtonIcon name="notes" /> メモ
          </Button>
          <Button variant="ghost" id="file-mode" type="button" className="icon-label" aria-pressed="false">
            <ButtonIcon name="file" /> ファイル
          </Button>
        </div>
        <div id="file-fields" className="file-box" hidden>
          <label htmlFor="file">ファイルを選択</label>
          <input id="file" type="file" />
        </div>
        <div id="document-body" className="document-body note-body" role="textbox" aria-multiline="true" aria-label="メモ本文" />
        <div className="field" id="document-label-field" hidden>
          <input id="document-labels" type="text" aria-label="ラベル" placeholder="#abcd #1234" />
        </div>
        <div id={"document-related"} className={"document-related"}></div>
        <div id="document-attachment-drop" className="attachment-drop-area" hidden>
          <ul id="document-attachments" className="attachment-gallery" aria-label="添付ファイル" hidden />
        </div>
        <p className="status" id="document-status" role="status" />
        <p className="status" id="document-index-status" role="status" />
      </div>
      <section className="note-close-confirmation" id="note-close-confirmation" aria-labelledby="note-close-title" hidden>
        <p id="note-close-title">保存せずに閉じますか？</p>
        <div className="row">
          <Button variant="ghost" type="button" id="note-keep-editing">編集に戻る</Button>
          <Button variant="ghost" type="button" id="note-discard">閉じる</Button>
        </div>
      </section>
      <footer className={"note-footer"}>
        <div id={"note-format-tools"} className={"note-format-tools"} role={"group"} aria-label={"書式"} hidden>
          <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} data-command={"formatBlock"} data-value={"h2"} aria-label={"見出し"} title={"見出し"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-heading"} /></svg></Button>
          <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} data-command={"bold"} aria-label={"太字"} title={"太字"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-bold"} /></svg></Button>
          <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} data-command={"italic"} aria-label={"斜体"} title={"斜体"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-italic"} /></svg></Button>
          <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} data-command={"insertUnorderedList"} aria-label={"箇条書き"} title={"箇条書き"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-bullets"} /></svg></Button>
        </div>
        <div className={"note-actions"}>
          <button type="button" className="icon-button" id="document-more"
            aria-label="メニュー" title="メニュー" aria-controls="document-menu" aria-expanded="false">
            <ButtonIcon name="more" />
          </button>
          <button type="button" className="primary icon-button" id="document-save"
            aria-label="保存" title="保存" hidden>
            <ButtonIcon name="check" />
          </button>
          <button type="button" className="icon-button" id="document-close"
            aria-label="閉じる" title="閉じる">
            <ButtonIcon name="close" />
          </button>
        </div>
      </footer>
    </dialog>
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
            aria-label="PDFを新しいタブで開く" title="PDFを新しいタブで開く" hidden>
            <span className="attachment-preview-control"><ButtonIcon name="open-tab" /></span>
          </a>
          <button id="attachment-preview-prev" type="button"
            className="attachment-preview-control attachment-preview-prev" aria-label="前へ" title="前へ">
            <ButtonIcon name="previous" />
          </button>
          <button id="attachment-preview-next" type="button"
            className="attachment-preview-control attachment-preview-next" aria-label="次へ" title="次へ">
            <ButtonIcon name="next" />
          </button>
          <div className="attachment-preview-actions">
            <button id="attachment-preview-close" type="button" className="attachment-preview-control"
              aria-label="プレビューを閉じる" title="プレビューを閉じる">
              <ButtonIcon name="close" />
            </button>
            <a id="attachment-preview-download" className="attachment-preview-control"
              aria-label="原本をダウンロード" title="原本をダウンロード" hidden>
              <ButtonIcon name="download" />
            </a>
          </div>
          <div className="attachment-playback-speed-control" hidden>
            <select className="attachment-playback-speed" aria-label="再生速度" title="再生速度" defaultValue="1">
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

// 音声と動画で、縦中央の再生・一時停止をはさんで前後のスキップを置く。
function AttachmentPlaybackControls() {
  return (
    <div className="attachment-playback" role="group" aria-label="再生とスキップ" hidden>
      {[-10, 0, 10, -30, 30].map((seconds) => {
        if (seconds === 0) {
          return (
            <button type="button" key={seconds} className="attachment-preview-control attachment-playback-toggle" aria-label="再生" title="再生">
              <ButtonIcon name="play" /><ButtonIcon name="pause" />
            </button>
          );
        }
        const label = `${Math.abs(seconds)}秒${seconds < 0 ? "戻す" : "進む"}`;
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
    <div className="attachment-playback-bar" role="group" aria-label="再生位置と音量" hidden>
      <span className="attachment-playback-time" />
      <input className="attachment-playback-seek" type="range" min="0" step="any" aria-label="再生位置" />
      <span className="attachment-playback-remaining" />
      <button type="button" className="attachment-playback-mute" aria-label="ミュート" title="ミュート">
        <ButtonIcon name="volume" /><ButtonIcon name="mute" />
      </button>
      <input className="attachment-playback-volume" type="range" min="0" max="1" step=".01" aria-label="音量" />
      <button type="button" className="attachment-playback-fullscreen" aria-label="全画面切り替え" title="全画面切り替え">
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
        <h2 id="document-information-title">インフォメーション</h2>
        <form method="dialog">
          <button type="submit" className="icon-button" aria-label="閉じる" title="閉じる">
            <ButtonIcon name="close" />
          </button>
        </form>
      </div>
      <dl id="document-meta" />
      <div id="document-information-source" />
      <p className="status" id="document-information-status" role="status" />
    </dialog>
  );
}

// メモを開いている場合と一覧から開いた場合で、同じ操作メニューを使う。
function DocumentMenu() {
  return (
    <div className="note-menu-panel" id="document-menu" popover="auto" role="group" aria-label="メニュー">
      <div id="document-format-field" hidden>
        <label htmlFor="document-format">形式</label>
        <select id="document-format">
          <option value="text">プレーンテキスト</option>
          <option value="markdown">Markdown</option>
          <option value="html">HTML</option>
        </select>
      </div>
      <Button variant="ghost" type="button" className="icon-label" id="document-information"
        aria-haspopup="dialog" aria-controls="document-information-dialog">
        <ButtonIcon name="info" /> インフォメーション
      </Button>
      <a className="download icon-label" id="document-download" hidden>
        <ButtonIcon name="download" /> 原本をダウンロード
      </a>
      <details id="note-images" className="import-detail" hidden>
        <summary><ButtonIcon name="paperclip" /> 画像を添付</summary>
        <div className="field">
          <label htmlFor="image-files">画像ファイル</label>
          <input id="image-files" type="file" accept="image/png,image/jpeg,image/webp" multiple />
        </div>
        <div className="field">
          <label htmlFor="image-folder">画像フォルダー</label>
          <input id="image-folder" type="file" webkitdirectory="" multiple />
        </div>
      </details>
      <Button variant="ghost" id="retry" type="button" className="icon-label" hidden>
        <ButtonIcon name="restore" /> <span id="retry-label">索引化を再試行</span>
      </Button>
      <Button variant="ghost" type="button" className="icon-label" id="document-trash" hidden />
      <p className="status" id="document-menu-status" role="status" />
    </div>
  );
}

createRoot(document.getElementById("web-root")).render(<App />);
