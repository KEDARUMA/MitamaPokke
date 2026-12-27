import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "@heroui/react";
import { startWorkspace } from "./workspace.js";

// 認証が済んだ後に表示する既存の資料ワークスペース。
function App() {
  const requireToken = document.body.dataset.requireToken === "true";
  const [sidebarOpen, setSidebarOpen] = useState(true);
  useEffect(() => { queueMicrotask(startWorkspace); }, []);
  return (
    <>
      <IconDefinitions />
      <Header sidebarOpen={sidebarOpen} onToggleSidebar={() => setSidebarOpen((open) => !open)} />
      <Login />
      <main id="app" hidden={requireToken}>
        <LibraryWorkspace sidebarOpen={sidebarOpen} />
        <RegisterDialog />
        <SettingsDialog />
        <NoteDialog />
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
      <symbol id={"icon-lock"} viewBox={"0 0 24 24"}>
        <rect x={"5"} y={"10"} width={"14"} height={"10"} rx={"2"} />
        <path d={"M8 10V7a4 4 0 0 1 8 0v3m-4 4v2"} />
      </symbol>
      <symbol id={"icon-notes"} viewBox={"0 0 24 24"}>
        <path d={"M6 3h8l4 4v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"} />
        <path d={"M14 3v5h4M8 12h6m-6 4h6"} />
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

function Header({ sidebarOpen, onToggleSidebar }) {
  const sidebarAction = sidebarOpen ? "サイドバーを閉じる" : "サイドバーを開く";
  return (
    <header className={"site-header"}>
      <div className={"header-inner"}>
        <span className={"brand"}>{"MitamaPokke"}</span>
        <div className={"header-tools"} id={"header-tools"} hidden>
          <form id={"search"} className={"header-search"} role={"search"}>
            <label className={"visually-hidden"} htmlFor={"query"}>{"本文を検索"}</label>
            <input id={"query"} type={"search"} placeholder={"メモを検索"} maxLength={"120"} required />
            <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} id={"library-back"} hidden aria-label={"検索を閉じる"} title={"検索を閉じる"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-close"} /></svg></Button>
            <Button variant="ghost" isIconOnly id={"search-button"} className={"icon-button"} type={"submit"} aria-label={"検索"} title={"検索"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-search"} /></svg></Button>
          </form>
          <div className={"header-actions"}>
            <Button variant="ghost" isIconOnly type="button" className="icon-button" id="sidebar-toggle"
              aria-label={sidebarAction} title={sidebarAction} aria-controls="library-sidebar"
              aria-expanded={sidebarOpen} onPress={onToggleSidebar}>
              <svg className="ui-icon" aria-hidden="true" focusable="false"><use href="#icon-sidebar" /></svg>
            </Button>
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

function RegisterDialog() {
  return (
    <dialog className={"panel"} id={"register-dialog"} aria-labelledby={"register-heading"}>
      <div className={"dialog-heading"}>
        <h2 id={"register-heading"}>{"資料を登録"}</h2>
        <form method={"dialog"}><button>{"閉じる"}</button></form>
      </div>
      <form id={"register"}>
        <div className={"mode"} role={"group"} aria-label={"登録する資料の種類"}>
          <Button variant="ghost" id={"text-mode"} type={"button"} aria-pressed={"true"}>{"メモ"}</Button>
          <Button variant="ghost" id={"file-mode"} type={"button"} aria-pressed={"false"}>{"ファイル"}</Button>
        </div>
        <div id={"text-fields"}>
          <div className={"field"}>
            <label htmlFor={"note-format"}>{"本文の形式"}</label>
            <select id={"note-format"}>
              <option value={"text"}>{"プレーンテキスト"}</option>
              <option value={"markdown"}>{"Markdown"}</option>
              <option value={"html"}>{"HTML"}</option>
            </select>
          </div>
          <input type={"hidden"} id={"title"} />
          <div className={"field"}>
            <label htmlFor={"body"}>{"本文"}</label>
            <textarea id={"body"} placeholder={"保存するテキストを入力"}></textarea>
          </div>
        </div>
        <div id={"file-fields"} className={"file-box"} hidden>
          <label htmlFor={"file"}>{"ファイルを選択"}</label>
          <input id={"file"} type={"file"} disabled />
          <p className={"hint"} id={"file-hint"}>{"上限 8 MiB。テキスト形式のファイルは本文も検索できます。"}</p>
        </div>
        <details id={"note-images"} className={"import-detail"}>
          <summary>{"画像を添付"}</summary>
          <div className={"field"}>
            <label htmlFor={"image-files"}>{"画像ファイル"}</label>
            <input id={"image-files"} type={"file"} accept={"image/png,image/jpeg,image/webp"} multiple />
          </div>
          <div className={"field"}>
            <label htmlFor={"image-folder"}>{"画像フォルダー"}</label>
            <input id={"image-folder"} type={"file"} webkitdirectory={""} multiple />
            <p className={"hint"}>{"本文から参照する画像は、本文と同じフォルダーを選ぶと相対パスを保てます。"}</p>
          </div>
        </details>
        <div className={"row actions"}>
          <Button variant="primary" className={"primary"} id={"save"} type={"submit"}>{"登録"}</Button>
          <Button variant="ghost" id={"sample"} type={"button"}>{"サンプルを入力"}</Button>
        </div>
      </form>
      <p className={"status"} id={"register-status"} role={"status"}></p>
      <article className={"receipt"} id={"receipt"} aria-label={"登録した資料"} hidden>
        <h3 id={"receipt-name"}></h3>
        <p className={"state"} id={"receipt-state"} role={"status"}></p>
        <p className={"state"} id={"semantic-state"} role={"status"} hidden></p>
        <div className={"row"}>
          <a className={"download"} id={"receipt-download"} download>{"原本をダウンロード"}</a>
          <Button variant="ghost" id={"retry"} type={"button"} hidden>{"索引化を再試行"}</Button>
        </div>
        <div id={"receipt-note"}></div>
      </article>
    </dialog>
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
        <div id={"document-body"} className={"document-body note-body"} aria-label={"メモ本文"}></div>
        <div id={"document-related"} className={"document-related"}></div>
        <div id={"document-labels"} className={"label-chips"}></div>
        <p className={"status"} id={"document-status"} role={"status"}></p>
      </div>
      <footer className={"note-footer"}>
        <div id={"note-format-tools"} className={"note-format-tools"} role={"group"} aria-label={"書式"} hidden>
          <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} data-command={"formatBlock"} data-value={"h2"} aria-label={"見出し"} title={"見出し"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-heading"} /></svg></Button>
          <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} data-command={"bold"} aria-label={"太字"} title={"太字"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-bold"} /></svg></Button>
          <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} data-command={"italic"} aria-label={"斜体"} title={"斜体"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-italic"} /></svg></Button>
          <Button variant="ghost" isIconOnly type={"button"} className={"icon-button"} data-command={"insertUnorderedList"} aria-label={"箇条書き"} title={"箇条書き"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-bullets"} /></svg></Button>
        </div>
        <div className={"note-actions"}>
          <Button variant="ghost" type={"button"} id={"document-cancel"} hidden>{"キャンセル"}</Button>
          <Button variant="primary" type={"button"} id={"document-save"} className={"primary icon-label"} hidden>
            <svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-check"} /></svg>
            {"保存"}
          </Button>
          <details className={"note-menu"} id={"document-menu"}>
            <summary aria-label={"メモのその他の操作"} title={"メモのその他の操作"}><svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-more"} /></svg></summary>
            <div className={"note-menu-panel"}>
              <Button variant="ghost" type={"button"} className={"icon-label"} id={"document-edit"} hidden>
                <svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-edit"} /></svg>
                {"本文を編集"}
              </Button>
              <div id={"document-format-field"} hidden>
                <label htmlFor={"document-format"}>{"形式"}</label>
                <select id={"document-format"}>
                  <option value={"text"}>{"プレーンテキスト"}</option>
                  <option value={"markdown"}>{"Markdown"}</option>
                  <option value={"html"}>{"HTML"}</option>
                </select>
              </div>
              <dl id={"document-meta"}></dl>
              <a className={"download icon-label"} id={"document-download"} hidden>
                <svg className={"ui-icon"} aria-hidden={"true"} focusable={"false"}><use href={"#icon-download"} /></svg>
                {"原本をダウンロード"}
              </a>
              <details id={"document-label-editor"} hidden>
                <summary>{"ラベルを編集"}</summary>
                <div id={"document-label-buttons"} className={"label-chips"}></div>
                <form id={"document-label-form"}>
                  <label htmlFor={"document-label"}>{"ラベルを追加"}</label>
                  <div className={"search-row"}>
                    <input id={"document-label"} maxLength={"100"} required />
                    <Button variant="ghost" type={"submit"}>{"追加"}</Button>
                  </div>
                </form>
              </details>
              <Button variant="ghost" type={"button"} className={"icon-label"} id={"document-trash"} hidden></Button>
            </div>
          </details>
          <Button variant="ghost" type={"button"} id={"document-close"}>{"閉じる"}</Button>
        </div>
      </footer>
    </dialog>
  );
}

createRoot(document.getElementById("web-root")).render(<App />);
