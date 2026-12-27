# MitamaPokke

テキストやファイルを登録し、あとからChatGPTで探して使うための個人向けメモ基盤です。Google Keepからの移行と、文書・画像・音声・動画を横断した検索を初期版の目標としています。

## 現在の実装

MCPとHTTP APIから登録した原本をR2に保存し、期限付きリンクで取得できます。テキストの索引処理状態をD1に記録し、処理完了後は本文の部分一致で検索できます。検索結果には一致箇所と原本リンクが含まれます。UTF-8とBOM付きUTF-16のテキストを扱います。

ブラウザ用のローカル検証画面で原本登録と本文検索を試せます。個人PlusのChatGPT WebからSecure MCP Tunnel経由で本文を検索し、添付のテキスト・画像・音声・動画・PDF・Excelの原本が一致することを確認しました。Workers AIを有効にした検証環境では、ChatGPTの会話から言い換えでテキストを検索できることも確認しました。画像・音声・動画・PDF・Excelの索引化と、各ノートアプリの書き出しの取り込みにも対応しています。

## ローカルで試す

Node.js 24以上とnpmが必要です。
Web画面はReactとHeroUIで構成し、Workerがビルド済みのJavaScriptとCSSを同じオリジンから配信します。

```sh
npm ci
npm test
npm run build
```

起動する場合は、`.dev.vars.example` を `.dev.vars` にコピーし、`DOWNLOAD_SIGNING_KEY` にランダム値を設定します。APIを直接呼ぶ場合は、`POC_API_TOKEN` に別のランダム値を設定します。各値は `openssl rand -hex 32` で生成できます。

```sh
npm run db:migrate
npm run dev:preview
```

[ローカル検証画面](http://127.0.0.1:8787/) をEdgeで開き、「新規登録」からメモやファイルを登録します。既存資料は初回表示時に一覧に追加されます。上部の検索欄から本文を探せます。通常の一覧と検索結果は、カードとリストを切り替え、作成日・更新日・名前・ラベル・ファイルタイプ・サイズで並べ替えられます。ラベルが複数ある資料は、名前順で最初のラベルを並べ替えに使います。ゴミ箱に移動した資料は通常の一覧と検索から外れ、左サイドバーの「ゴミ箱」から戻せます。

「メモ」ではプレーンテキスト、Markdown、HTMLを選べます。「ファイル」からもUTF-8のMarkdownとHTMLをメモとして登録できます。画像はPNG・JPEG・WebPに対応し、相対パスで参照している画像は本文中に表示されます。サブフォルダーを含む場合は、本文のあるフォルダーを「画像フォルダー」で選びます。外部画像は読み込みません。意味検索が有効な環境では、添付画像の検索結果に参照元のメモが付きます。

メモ本文へのドロップと「ファイル」からの登録では、ZIPを含む任意の形式を1件300 MBまで保存できます。登録容量を変える場合は起動時に指定します。容量は十進MBで、`unlimited` はアプリ側の上限を解除します。

```sh
npm run dev:preview -- --var WEB_UPLOAD_LIMIT_MB:500
npm run dev:preview -- --var WEB_UPLOAD_LIMIT_MB:unlimited
```

新規登録と既存メモの編集は同じ画面で行います。新規登録時は「メモ」「ファイル」から選びます。「⋮」の「形式」でプレーンテキスト・Markdown・HTMLを選べます。MarkdownとHTMLでは下部の書式バーを使えます。本文の下にあるラベル欄に `#仕事 #1234` のように入力できます。ラベルは本文と別に保存され、一覧の絞り込みに使えます。保存してもメモIDと添付はそのままで、検索は更新後の本文を使います。登録時のファイルは「⋮」から原本としてダウンロードできます。

### HTTP APIを直接試す

検証画面を開かずにAPIだけを起動する場合は、次を実行します。

```sh
npm run dev
```

別のターミナルで、`MITAMAPOKKE_TOKEN` に設定したAPIトークンを入れて実行します。

```sh
printf 'MitamaPokkeの動作確認用メモ\n' |
  curl --fail-with-body --silent --show-error \
    -H "Authorization: Bearer ${MITAMAPOKKE_TOKEN}" \
    -H 'Content-Type: text/plain' \
    -H 'X-File-Name: sample.txt' \
    --data-binary @- http://127.0.0.1:8787/api/files
```

返された `downloadUrl` を開くと原本を取得できます。ローカル起動ではWranglerのR2とD1のエミュレーションを使います。

### 索引化の状態と検索

登録レスポンスの `id` を `MITAMAPOKKE_FILE_ID` に設定します。

```sh
curl --fail-with-body --silent --show-error \
  -H "Authorization: Bearer ${MITAMAPOKKE_TOKEN}" \
  "http://127.0.0.1:8787/api/files/${MITAMAPOKKE_FILE_ID}/index"

curl --fail-with-body --silent --show-error \
  -H "Authorization: Bearer ${MITAMAPOKKE_TOKEN}" \
  -H 'Content-Type: application/json' \
  --data '{"query":"動作確認用メモ"}' http://127.0.0.1:8787/api/search
```

`indexStatus` は、処理待ちの `pending`、処理中の `processing`、検索可能な `indexed`、対象外の `skipped`、失敗した `failed` のいずれかです。索引の状態を保存していない原本は `not_indexed`、D1に接続できない場合は `unavailable` を返します。以前に登録した原本や失敗した原本は、同じ `/api/files/{id}/index` へ認証付きの `POST` を送って索引化できます。中断した処理は5分後に同じ手順で再試行できます。

MCPでは `get_original` で状態を確認し、`search_originals` で本文を検索できます。

### Workers AIの意味検索

個人Cloudflareアカウントの `WORKERS_AI_ACCOUNT_ID` と、同じアカウントに限定した `WORKERS_AI_API_TOKEN` を `.dev.vars` に設定してから、`npm run db:migrate` と `npm run dev:preview` を実行します。トークンの作成手順は [CloudflareのREST APIガイド](https://developers.cloudflare.com/workers-ai/get-started/rest-api/) を参照してください。

有効にすると、登録時はテキストのファイル名と本文、または画像の原本を、意味検索時は検索語を `@cf/google/embeddinggemma-2` に送ります。画像の意味索引は PNG・JPEG・WebP に対応し、検索語からテキストと画像を同時に探せます。原本と検索索引はローカルに保存します。推論にはCloudflareの利用量が発生します。検証には架空の資料を使ってください。

検索方式は `text`（部分一致）、`semantic`（意味検索）、`hybrid`（両方）から選べます。HTTP APIのJSONとMCPツールで同じ `mode` を指定できます。方式を省略すると、Workers AIが有効な環境は `hybrid`、通常のローカル環境は `text` です。両方を使う検索で推論に失敗した場合は部分一致の結果と失敗状態を返します。

意味検索で候補を絞るコサイン類似度の初期値は、テキストが0.68、画像が0.64です。架空の日本語メモと画像を使い、関連する資料と無関係な資料を比較して調整しました。

既存のローカル環境には `npm run db:migrate` でマイグレーションを適用します。登録済みの資料は、認証付きの `POST /api/files/{id}/index` で意味索引を作成できます。同じ操作で、失敗した処理や対象外になっていた対応形式の画像を再試行できます。

### 音声・動画の時刻付き検索

FFmpegとffprobeが使える端末で、`.dev.vars` の `MEDIA_API_TOKEN` に `openssl rand -hex 32` で生成した別の値を設定します。`npm run db:migrate` を実行し、`npm run dev:media` と `npm run dev:preview` を別々のターミナルで起動します。

原本の切り出しはローカルで行います。発言はモノラルWAVに変換し、Cloudflare Workers AIのWhisperで文字起こしします。動画の映像は音声を除いて4秒ごとに分割します。文字起こしと映像の区間を同じEmbeddingGemma 2で索引化します。

意味検索は、原本ごとに最も近い発言または場面を返します。結果には原本リンクと秒単位の `startSeconds`、`endSeconds`、一致した内容を示す `matchType`（`speech` または `scene`）が付きます。架空の資料で確認したコサイン類似度の初期値は発言が0.72、場面が0.66です。既存の音声・動画も索引の作成を再リクエストできます。PoCでは1ファイル8 MiB、長さ60秒までを対象とします。

### PDF・Excelの参照位置付き検索

Pythonの仮想環境を用意し、`.dev.vars` の `DOCUMENT_API_TOKEN` に別のランダムな値を設定します。Workers AIの設定を済ませた上で、`npm run db:migrate` を実行し、`npm run dev:documents` と `npm run dev:preview` を別々のターミナルで起動します。

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r scripts/document-requirements.txt
```

PDFは文字レイヤーをページごとに読み取ります。Excelの `.xlsx` は、シートの最初のデータ行が文字列だけなら列見出しとして使い、その後の行の値に添えます。数式セルには保存済みの計算結果を使います。原本はローカルで読み取り、EmbeddingGemma 2には索引化する文字列を送ります。

意味検索の結果には原本リンクに加え、`location.page`、または `location.sheetName` と `location.cellRange` が付きます。登録済みの原本は認証付きの `POST /api/files/{id}/index` で再索引化できます。PoCの対象は、1ファイル8 MiBまでの文字レイヤー付きPDF（50ページまで）と `.xlsx`（全シート合計500行まで、各行80列まで）です。

### エクスポートZIPの自動判定

「設定」から「ノートを取り込む」を開きます。既定の「ZIPの中身から自動判定」を使うと、ZIPを保存し、内容から取り込み元を特定できた場合に処理を開始します。判定にはKeepのメモJSON、Notionのページ・データベースのIDや分割ZIP、OneNoteのセクションのヘッダー、Apple Notesで作成されたことを示すPDF内の情報を使います。ZIP自体の名前は判定に使いません。

手がかりのないMarkdown・PDFなどや、複数の対応形式が混在するZIPでは、取り込み履歴から形式を選びます。その場で保存済みZIPを使うので、再アップロードは不要です。EvernoteのENEXや単体のMarkdown・PDF・OneNoteセクションは、画面で移行元を選んで取り込めます。

### Google Keepの取り込み

`npm run db:migrate` を実行し、`npm run dev:preview` でローカル画面を開きます。「ノートを取り込む」で、Keepを含むGoogle TakeoutのZIPを展開せずに選びます。本文、タイトル、添付、ラベル、チェックリストの完了状態、作成・更新日時、ピン留め、アーカイブ状態が引き継がれます。ゴミ箱のメモは除外されます。[Google Keepのエクスポート手順](https://support.google.com/keep/answer/10017039)

ZIPの保存が完了した後は、途中で画面を閉じたりプロセスが止まったりしても、取り込み履歴の「取り込みを再開」から続行できます。処理中のサーバーが強制終了した場合は、最後の進捗記録から最大5分で再開できます。同じZIPを選んだときは登録済みのメモと添付を再利用し、件数を履歴に表示します。取り込んだメモは既存の部分一致検索とMCPの `search_originals` から探せます。設定済みの意味検索にも追加されます。

ローカルPoCは1件のZIPを単位とし、256 MiB、ZIP内12,000項目、メモJSON 1 MiB、添付1件8 MiBまで扱います。個別ZIP内にメモが参照する添付が含まれている必要があります。実データを本番へ取り込む前に、本番環境の永続ストレージとアップロード上限を確認してください。

### 認証付きのWeb画面

HTTPS環境で `WEB_UI_TOKEN` をWorkerのシークレットに設定すると、トップページでWebアクセストークンを使ってログインできます。MCPの `POC_API_TOKEN` とは別に `openssl rand -hex 32` で生成します。画面は入力したトークンをメモリに持ち、タブの再読み込みや「画面をロック」でログイン画面に戻ります。

`npm run dev:preview` では、`127.0.0.1` のWeb画面でログインを省略します。スマホ向けにローカルHTTPSを用意した場合は、起動時に `--var LOCAL_WEB_PREVIEW_ORIGIN:https://192.168.0.26:8787` のように実際のHTTPSオリジンを指定すると、そのURLのWeb画面でもログインを省略できます。そのURLに接続できる端末から、登録済みの資料を閲覧・編集できます。

再開には、ZIPの原本を保存したR2と取り込み履歴を記録したD1の両方が必要です。Workerを更新する場合も同じR2とD1を使います。運用環境で架空のZIPの保存・再開まで確認してから、実データを取り込んでください。

### EvernoteとNotionの取り込み

「ノートを取り込む」の「移行元」で形式を選び、書き出したファイルをそのまま指定します。ファイルの保存後は、Keepと同じ履歴から一時停止した取り込みを再開できます。再投入時は、同じノートやページと添付を再利用します。

- **Evernote**はUTF-8のENEXを使用します。タイトル、本文、タグ、書き出しに含まれる作成・更新日時、添付を移行します。本文を検索用のテキストとして保存し、もとのENEXもローカルに保持します。暗号化された本文はENEXに残ります。[Evernote公式のENEX書き出し手順](https://help.evernote.com/hc/en-us/articles/209005557-Export-Notes-and-Notebooks-as-ENEX-or-HTML)
- **Notion**はサブページを含めた「Markdown & CSV」のZIPを使用します。ページ階層、データベースのCSVの値、Markdownから参照される同梱添付を移行します。MarkdownとCSVは元のバイト列を保持します。検索結果の詳細から階層と元ファイル名を確認できます。[Notion公式の書き出し手順](https://www.notion.com/help/export-your-content)

ローカルPoCは、元ファイル1件256 MiB、添付1件8 MiBまでを扱います。ENEXはノート1件あたり24 MiB、NotionはMarkdown・CSV各4 MiBまでです。Notionの外部URLは参照として元のMarkdownに残り、添付の取得元は同梱のファイルです。

### Apple NotesとOneNoteの取り込み

- **Apple Notes**は、書き出したMarkdownまたはPDFを選びます。複数の書き出しを一度に移す場合は、フォルダーと関連ファイルをまとめたZIPを選べます。Markdownの相対リンクが指す同梱ファイルを添付にし、PDFは文字レイヤーをページ番号付きで索引化します。原本は元のバイト列で保持します。書き出しに含まれない添付やメタデータは取り込み対象にできません。[Apple Notesの書き出し手順](https://support.apple.com/guide/notes/import-export-and-print-notes-not201900c07/4.13/mac/26)
- **OneNote**は、個人用OneDriveから書き出したノートブックZIPまたは単体の `.one` を選びます。ZIP内のフォルダーとセクション、ページの入れ子を出典として表示します。ページ本文、表の文字、取得できる画像・埋め込みファイルを移行します。検索結果の詳細から元のセクションもダウンロードできます。配置や手書きの見た目は元セクションに残り、検索には抽出できた文字を使います。[OneNoteの書き出し手順](https://support.microsoft.com/en-gb/onenote/export-and-import-onenote-notebooks) · [OneNoteファイル形式](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-one/)

Apple NotesのPDFとOneNoteは、前述の `DOCUMENT_API_TOKEN` とローカル文書読み取りサービスを使います。OneNoteを使う場合はRustを入れ、セクション読み取り用プログラムをビルドしてからサービスを起動します。読み取り用ライブラリは [onenote_parser](https://docs.rs/onenote_parser/2.1.1/onenote_parser/) です。

```sh
cargo build --locked --release --manifest-path scripts/onenote-parser/Cargo.toml
npm run dev:documents
```

ローカルPoCでは、書き出し・ZIP1件256 MiB、Apple Notesのノートまたは添付1件8 MiB、OneNoteのセクション1件8 MiBを上限とします。OneNoteはセクション1件500ページまで、添付の合計8 MiBまでです。

## ChatGPT連携の検証条件

- 個人のChatGPT Plusと、同じアカウントの個人用OpenAI Platformを確認します。検証用のSecure MCP Tunnelをローカルの `/mcp` に接続し、ChatGPT Webで個人用プラグインとして追加します。
- トンネルの接続先は、架空の資料だけを入れたローカル環境に分離します。MCPサーバーの認証には `POC_API_TOKEN`、原本リンクの発行には `DOWNLOAD_SIGNING_KEY` を使います。
- `register_attachment` を使い、6形式のサンプルを実際のChatGPT会話から登録します。返されたリンクで原本を取得し、元のファイルと照合します。配信先は `FILE_DOWNLOAD_HOSTS` で管理し、既定では `files.oaiusercontent.com` と実機で確認した `sdmntprjapaneast.oaiusercontent.com` を完全一致で許可します。
- 音声・動画はGPT-6.3 Astraで1件ずつ添付して確認しました。Excelは単独での添付を確認しました。
- MCPで受け取る原本の上限は1ファイル8 MiBです。ダウンロードリンクは発行から10分間有効です。リンクを持つ人は期限内に原本を取得できるため、実機検証には架空の資料を使います。

[Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) · [MCPのファイル入力仕様](https://developers.openai.com/plugins/reference)

## 設計資料

[デザインルール](docs/design-rules.md)

[初期調査と設計案](docs/memo-app-handoff.md)
