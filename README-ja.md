# MITAMA POKKE

[English](README.md)

テキストやファイルを登録し、あとからChatGPTで探して使える個人向けメモアプリです。Google Keepからの移行や、文章・文書・画像・音声・動画の検索に対応しています。

## MITAMA POKKEを作った理由

Google Keepを使っていて、いくつか不便に感じることがありました。無料の個人用GoogleアカウントではMCP経由でChatGPTにつなげられず、添付できるファイル形式も限られるので、別の場所にファイルを保存する手間がかかりました。検索は文字列の部分一致なので、言い回しが少し違うだけで見つからないことがあります。書式の選択肢が少なく、長いメモを整理するのにも苦労しました。

こうした不便を一つのアプリで解消したくて、MITAMA POKKEを作りました。会話やファイルを見つけたその場でメモに残し、読みやすく整え、元の言い回しを忘れても探し出せるようにしたかったからです。

## できること

- **ChatGPTからメモを保存・検索する。** MCPでChatGPTなどにつなげば、「今のをメモして」「メモから旅行のアイデアを検索して」と頼めます。
- **形式を問わずファイルを添付する。** サイズ上限の範囲で原本を添付でき、対応する画像・動画・音楽などの音声ファイルはアプリ内でプレビューできます。
- **内容や意味で探す。** RAG検索で、言い回しが違うメモや対応形式の画像・動画を内容から探せます。ファイル名に書かれていなくても、「赤い花」のような言葉で検索できます。
- **メモの書式を整える。** プレーンテキスト、Markdown、HTMLで書けます。MarkdownとHTMLには書式ツールバーがあります。
- **アプリとしてインストールする。** PWA対応のWebアプリを対応ブラウザーからインストールすると、ネイティブアプリのように起動できます。
- **共有メニューからメモを投稿する。** 端末の共有に対応するアプリから、テキスト・リンク・写真・ファイルを送れます。Windows・AndroidではインストールしたWebアプリ、iPhone・MacではMITAMA POKKEのショートカットを使います。 [端末からの共有手順](docs/sharing.md)
- **自分のCloudflareアカウントで使う。** テキスト中心のメモ約3,000件は、個人利用で無料枠に収めるための目安です。実際の利用量は、添付の容量や検索・索引作成の頻度で変わります。 [Cloudflareの料金と無料枠](https://developers.cloudflare.com/workers/platform/pricing/)

## 表示言語

WebアプリとChatGPTの検索ウィジェットは、初期表示が英語です。日本語、英語、中国語（簡体字）、ヒンディー語、スペイン語を選べます。Webアプリでは「設定 → 表示言語」で選び、同じブラウザーに保存します。ウィジェットは画面上部で選び、ChatGPTがブラウザーへの保存を許可する場合は次回も同じ言語を使います。

セットアップCLIの英語版は `npm run setup:cloudflare`、日本語版は `npm run setup:cloudflare-ja` です。生成するiPhone・Macショートカットは初期設定が英語です。他の言語で生成するには `--iphone-share --shortcut-language ja` のように指定します。指定できる値は `en`、`ja`、`zh-Hans`、`hi`、`es` です。

- インストール済みのショートカットの言語を変えるには、希望の言語を指定して生成し直し、端末にインストールします。
- MITAMA POKKEの共有メモ画面は、Webアプリの「設定 → 表示言語」に従います。初期表示は英語です。
- 端末の共有メニュー自体は、端末の言語設定に従います。

## 現在の実装

MCPとHTTP APIから登録した原本をR2に保存し、期限付きリンクで取得できます。テキストの索引処理状態をD1に記録し、処理完了後は本文の部分一致で検索できます。検索結果には一致箇所と原本リンクが含まれます。UTF-8とBOM付きUTF-16のテキストを扱います。

ブラウザ用のローカル検証画面で原本登録と本文検索を試せます。ChatGPT Webから本文を検索し、添付のテキスト・画像・音声・動画・PDF・Excelの原本が一致することを確認しました。Workers AIを有効にした検証環境では、ChatGPTの会話から言い換えでテキストを検索できることも確認しました。画像・音声・動画・PDF・Excelの索引化と、各ノートアプリの書き出しの取り込みにも対応しています。

## 自分のCloudflareアカウントにデプロイする

### ブラウザーからデプロイ

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FKEDARUMA%2FMitamaPokke)

1. ボタンを押してGitHubとCloudflareを承認し、自分のCloudflareアカウントを選びます。R2を初めて使う場合は、Cloudflareで有効化します。 [R2の開始条件](https://developers.cloudflare.com/r2/get-started/)
2. デプロイ画面の `INITIAL_SETUP_CODE` に、パスワードマネージャーなどで生成した20〜64文字の初期設定コードを入れます。Cloudflareが自分のWorker・D1・R2・キューを用意し、DBを初期化します。
3. デプロイ完了後に自分の公開URLを開き、同じ初期設定コードを入力します。専用のIDとパスワードを登録すると、ブラウザーでメモやファイルを登録・検索できます。

ボタン版では、Workers AIでベクトル化し、D1で意味検索します。ChatGPTのMCP接続や端末ショートカットを使う場合は、下のセットアップCLIが対応しています。

### セットアップCLIでデプロイ

[Cloudflareアカウントを作成](https://dash.cloudflare.com/sign-up)し、メールアドレスの確認とカード登録を済ませます。Node.js 24以上を用意し、cloneしたフォルダーのターミナルで実行します。

```sh
npm ci
npm run setup:cloudflare-ja
```

1. 「ブラウザーで開きますか？」でEnterを押すと、認証URLが既定のブラウザーで開きます。表示されたコードを入力し、自分のCloudflareアカウントでログインして権限を承認します。ターミナルに戻り、デプロイ先を選びます。このアカウントのメールアドレスがMITAMA POKKEの所有者になります。
2. R2やZero Trust Freeが未設定の場合は、「ブラウザーで開きますか？」でEnterを押してCloudflareの有効化画面を開きます。Cloudflareが求める規約や無料枠を超えた場合の課金条件は本人が確認します。有料プランが必要と表示されたら、ターミナルで `Ctrl+C` を押して終了してください。スクリプトからのプラン変更や決済は行いません。[R2の有効化](https://developers.cloudflare.com/r2/get-started/) · [Zero Trustのセットアップ](https://developers.cloudflare.com/cloudflare-one/setup/)
3. スクリプトがD1・R2・Vectorize・Workers AIを接続し、データが空の状態でWorkerをデプロイします。初回に `workers.dev` の名前を求められたら、ターミナルで入力します。Webの所有者限定ログインと、MCP・外部APIのManaged OAuthもここで設定します。
4. 「ブラウザーで開きますか？」でEnterを押して公開URLを開き、同じメールアドレスでCloudflareにログインします。ターミナルに表示された使い切りコードを入力し、今後のWebログイン方法を選びます。Cloudflareアカウントを選ぶとそのまま資料一覧が開きます。専用のIDとパスワードを選ぶと、その場で登録でき、次回から同じ公開URLで使えます。

iPhoneの共有メニューからURLや写真を登録する場合は、iCloudにログイン済みのMacで `npm run setup:cloudflare-ja -- --iphone-share` を使います。自分の公開URLと認証情報が入ったショートカットが生成されます。 [iPhone共有の設定と使い方](docs/sharing.md#cloudflare-accessを使う公開版)

このスクリプトで公開した既存環境は、同じフォルダーで再実行するとD1のデータを保持したまま新しいWebログインに対応します。登録済みの所有者はCloudflareログインを継続します。方式を選び直す場合は、[初期設定のリセット](#初期設定をやり直す)を使います。MCPと外部APIはManaged OAuthで利用できます。

WebのOAuthログインには、Cloudflare、Google、Google Workspace、GitHub、Microsoft Entra ID、Facebook、LinkedIn、Okta、OneLoginが使えます。Cloudflare以外を使う場合は、使うサービスをCloudflare Zero Trustの「Integrations → Identity providers」に登録してから、`npm run setup:cloudflare-ja` を再実行します。登録済みの方式が初期設定に追加されます。選んだサービスでログインし、表示されたアカウントを確認して登録します。セットアップに使ったCloudflareユーザーとメールアドレスが異なるアカウントも登録できます。[Cloudflareの認証プロバイダー設定](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/)

VectorizeとCloudflare Accessの反映は、処理ごとに最大5分待ちます。待っている処理と残りの待機時間が表示され、反映されると自動で先に進みます。`Ctrl+C` で中断できます。

途中で止まった場合や更新する場合は、同じフォルダーで `npm run setup:cloudflare-ja` を再実行します。更新する場合は、先にリポジトリの最新版を取得してください。既存の公開URLと保存先を使い、未適用のD1マイグレーションを適用し、アプリか認証設定に変更があればWorkerを更新します。認証が切れた場合は `npm run setup:cloudflare-ja -- --reauthenticate` で再認証できます。セットアップの進捗とシークレットはGit管理対象外の `.wrangler/cloudflare-setup/` に保存します。

MCPの接続先は公開URLの `/mcp` です。MCPのログインには初期設定で登録したOAuthプロバイダーと同じアカウントを使います。セットアップコマンドを開いたままブラウザーで初期設定を完了すると、選んだ方式だけがMCPに反映されます。先にコマンドを終了した場合は、初期設定の完了後に `npm run setup:cloudflare-ja` を再実行します。Webで専用IDとパスワードを選んだ場合は、MCPではセットアップ時のCloudflareアカウントを使います。外部API（`/api/…`）もセットアップ時のCloudflareアカウントで認証します。

既存の公開環境は、同じフォルダーで `npm run setup:cloudflare-ja` を一度実行してMCPの認証設定を更新し、MCPクライアントを再接続してください。以前にWebのOAuthを登録した環境でMCPの認証が通らない場合は、登録済みの方式でWebにログインしてから接続してください。

Managed OAuthに登録するクライアントがHTTPSのコールバックURLを指定している場合は、初回の起動時に `--redirect-uri` を渡します。複数のURLを登録する場合はオプションを繰り返します。公開後に追加する場合は、Cloudflare AccessでMCPまたは外部APIに対応するアプリのManaged OAuth設定を使います。[Managed OAuth](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/)

```sh
npm run setup:cloudflare-ja -- --redirect-uri https://client.example.com/oauth/callback
```

### 手動でデプロイする

1. clone先で `npm ci` を実行します。自分のCloudflareアカウントでZero Trustを有効にし、`wrangler.self-hosted.example.jsonc` を `wrangler.self-hosted.jsonc` にコピーします。設定に自分のアカウントIDと、作成したD1・R2の情報を入れます。Vectorizeは256次元・コサイン類似度の索引を作り、`original_id` の文字列メタデータ索引を追加します。[Vectorizeの作成手順](#cloudflare本番のvectorize)
2. `.dev.vars.self-hosted.json` に次の値をJSONで設定します。初期設定コードとダウンロード署名鍵は、別々に `openssl rand -hex 32` で生成します。Workers AIのアカウントIDには自分のCloudflareアカウントIDを設定し、同じアカウントで発行した推論用APIトークンを使います。

   ```json
   {
     "ACCESS_OWNER_EMAIL": "owner@example.com",
     "INITIAL_SETUP_CODE": "生成した64桁の16進コード",
     "DOWNLOAD_SIGNING_KEY": "別に生成した64桁の16進鍵",
     "WORKERS_AI_ACCOUNT_ID": "自分のCloudflareアカウントID",
     "WORKERS_AI_API_TOKEN": "自分のWorkers AI APIトークン"
   }
   ```

3. 自分のアカウントへデプロイします。Wranglerはセットアップとデプロイに使い、普段は発行されたURLをブラウザで開きます。

   ```sh
   npx wrangler d1 migrations apply DB --remote --config wrangler.self-hosted.jsonc
   npx wrangler deploy --config wrangler.self-hosted.jsonc --secrets-file .dev.vars.self-hosted.json
   ```

4. Cloudflare Accessで公開ホスト名を保護するSelf-hostedアプリを登録します。使うログイン方式を選び、`ACCESS_OWNER_EMAIL` と同じメールアドレスだけを許可するポリシーを作成します。Managed OAuthを有効にし、接続するMCPクライアントや外部APIクライアントのリダイレクトURIを登録します。添付の期限付きリンクをクライアントから取得できるように、`/files/*` はパス単位のBypassにします。この入口ではWorkerが署名と期限を検証します。[Workerを保護する](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) · [Managed OAuth](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/) · [パスの優先順位](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/)
5. ブラウザで公開URLを開き、Accessで本人としてログインします。`/setup` で使い切りコードを入力すると所有者登録が完了し、資料一覧が開きます。登録後は `/setup` が `404` になり、次回からはAccessのログインで資料一覧を開けます。

MCPには公開URLの `/mcp` を指定し、外部APIは同じURLの `/api/…` を使います。OAuth対応のクライアントでAccessの認証を完了すると利用できます。固定トークンを使う既存のショートカットなどは、Access設定で使う場合はOAuth対応のクライアントへ切り替えます。

### 初期設定をやり直す

コードの入力間違いではコードを消費しません。送信直後に通信が切れた場合は、公開URLのトップを開き直します。登録済みなら資料一覧が開き、未登録なら `/setup` で再試行できます。

セットアップスクリプトで公開した環境では、同じフォルダーで次を実行すると新しいコードが発行されます。

```sh
npm run setup:cloudflare-ja -- --reset-setup
```

手動でデプロイした環境では、リセット対応版をデプロイし、対象D1にマイグレーションを適用したうえで、Cloudflareを管理できる端末で実行します。`--remote` は本番D1、`--local` は指定した設定ファイルのローカルD1を対象にします。

```sh
node scripts/reset-setup.mjs --remote --config wrangler.self-hosted.jsonc
```

表示された新しいコードを使い、同じ許可済みアカウントで `/setup` を完了します。セットアップスクリプトで公開した環境では、ここでログイン方法を選び直します。以前のコードとMITAMA POKKEのWebセッションは無効になり、設定完了後はページが再び `404` になります。メモ、添付、検索索引はそのままです。新しいコードを確認できなかった場合も、コマンドを再実行して発行し直せます。

## ローカルで試す

Node.js 24以上とnpmが必要です。
Web画面はReactとHeroUIで構成し、Workerがビルド済みのJavaScriptとCSSを同じオリジンから配信します。

```sh
npm ci
npm test
npm run build
```

起動する場合は、`.dev.vars.local.example` を `.dev.vars` にコピーし、`DOWNLOAD_SIGNING_KEY` にランダム値を設定します。APIを直接呼ぶ場合は、`POC_API_TOKEN` に別のランダム値を設定します。各値は `openssl rand -hex 32` で生成できます。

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
printf 'MITAMA POKKEの動作確認用メモ\n' |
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

有効にすると、登録・変更時に検索索引を更新します。テキストと画像のベクトルは `@cf/google/embeddinggemma-2` で作成します。PNG・JPEG・WebPの画像の説明文と読み取れる文字は `@cf/google/gemma-4-26b-a4b-it` で取得します。検索用テキストとベクトル、処理状態はD1に保存し、原本はR2に保存します。推論にはCloudflareの利用量が発生します。

検索方式は `text`（ファイル名・ラベル・本文・説明文などの部分一致）、`semantic`（意味検索）、`hybrid`（両方）から選べます。HTTP APIのJSONとMCPツールで同じ `mode` を指定できます。方式を省略すると、Workers AIが有効な環境は `hybrid`、通常のローカル環境は `text` です。両方を使う検索で推論に失敗した場合は部分一致の結果と失敗状態を返します。

意味検索で候補を絞るコサイン類似度の初期値は、テキストが0.68、画像が0.64です。架空の日本語メモと画像を使い、関連する資料と無関係な資料を比較して調整しました。

既存のローカル環境には `npm run db:migrate` でマイグレーションを適用します。「設定 → 既存資料の検索索引を作成・再試行」で未索引の資料を処理できます。個別の資料やその添付は、資料画面の再試行ボタンまたは認証付きの `POST /api/files/{id}/index` で指定できます。未処理や失敗はD1に残り、原本を再アップロードせずに再試行できます。

### Cloudflare本番のVectorize

本番Workerに `VECTORIZE` をバインドすると、意味検索はVectorizeから近い候補を取得し、D1で資料の公開状態と最新の断片を確認します。ベクトルはD1にも保存し、同期の再試行に使います。Vectorizeのバインディングがないローカル環境では、D1のベクトルで検索できます。

セットアップCLIで公開した環境は、`.wrangler/cloudflare-setup/` に保存したデプロイ先を使います。手動で作った環境では、デプロイ時と同じ `wrangler.self-hosted.jsonc` を指定します。

新しいCloudflare環境を構築する場合は、以下の手順で索引を作成します。

1. 本番Workerと同じCloudflareアカウントで、256次元、コサイン類似度の索引を作り、`original_id` の文字列メタデータ索引を作ります。

   ```sh
   npx wrangler vectorize create mitamapokke-semantic --dimensions=256 --metric=cosine
   npx wrangler vectorize create-metadata-index mitamapokke-semantic --property-name=original_id --type=string
   ```

2. 本番D1にマイグレーションを適用します。本番のWrangler設定に、既存のD1・R2設定と合わせて次の項目を設定してデプロイします。`vars` に既存の項目がある場合はそこに追加します。

   ```jsonc
   "vectorize": [{ "binding": "VECTORIZE", "index_name": "mitamapokke-semantic" }],
   "triggers": { "crons": ["* * * * *"] },
   "vars": { "VECTORIZE_READS": "0" }
   ```

3. Cronは1回につき最大64ベクトルをD1から同期します。既存の埋め込みもそのまま使います。本番D1で次のSQLを実行し、未同期件数が0になったら、Vectorizeへの反映を数秒待って `VECTORIZE_READS` を `"1"` に変更し再デプロイします。

   ```sql
   SELECT count(*) AS pending_vectors
   FROM semantic_passages AS passage
   JOIN semantic_index AS state ON state.original_id = passage.original_id
   WHERE passage.vector_synced = 0 AND state.state = 'indexed';
   ```

新規登録や編集のベクトルは、埋め込み作成のあとに次回以降のCronで反映します。検索は種別ごとに近い断片から候補を取得します。少数の資料やゴミ箱の資料が候補の大部分を占める場合は、追加で候補を取得します。Vectorizeの取得件数と検索フィルターの上限に達した場合、結果が10件に満たないことがあります。

### 音声・動画の内容検索

Cloudflare Workers AIのEmbeddingGemma 2に原本を渡し、ファイルごとに内容を索引化します。「ピアノの楽曲」や「滝が映った動画」のように検索できます。検索結果から添付を開くと、既存のプレビューで先頭から再生します。

初回の対象は非圧縮PCMのWAV（4分まで）と、映像トラックがあり長さを読み取れる通常のMP4（45秒まで）です。どちらも8 MiBまでです。登録済みファイルは「設定 → 検索索引 → 作成・再試行」で更新できます。対象外の原本も、ファイル名などで検索できます。

この機能は既存のWorkerとキューを使います。Workers AI、R2、Vectorizeなどの利用をそれぞれの無料枠内に収めれば、Workers PaidやCloudflare Containersは不要です。

### PDF・Excelの参照位置付き検索

Pythonの仮想環境を用意し、`.dev.vars` の `DOCUMENT_API_TOKEN` に別のランダムな値を設定します。Workers AIの設定を済ませた上で、`npm run db:migrate` を実行し、`npm run dev:documents` と `npm run dev:preview` を別々のターミナルで起動します。

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r scripts/document-requirements.txt
```

PDFは文字レイヤーをページごとに読み取ります。Excelの `.xlsx` は、シートの最初のデータ行が文字列だけなら列見出しとして使い、その後の行の値に添えます。数式セルには保存済みの計算結果を使います。原本はローカルで読み取り、EmbeddingGemma 2には索引化する文字列を送ります。

意味検索の結果には原本リンクに加え、`location.page`、または `location.sheetName` と `location.cellRange` が付きます。登録済みの原本は認証付きの `POST /api/files/{id}/index` で再索引化できます。PoCの対象は、1ファイル8 MiBまでの文字レイヤー付きPDF（50ページまで）と `.xlsx`（全シート合計500行まで、各行80列まで）です。

### エクスポートZIPの自動判定

「設定 → インポート」でエクスポートファイルを選び、「取り込む」を押します。ZIPは中身から取り込み元を判定します。判定にはKeepのメモJSON、Notionのページ・データベースのIDや分割ZIP、OneNoteのセクションのヘッダー、Apple Notesで作成されたことを示すPDF内の情報を使います。ZIP自体の名前は判定に使いません。

手がかりのないZIPや複数の対応形式が混在するZIPでは、取り込み履歴から形式を選びます。その場で受信済みのZIPを使うので、再アップロードは不要です。単体のENEX・Markdown・PDF・OneNoteセクションは拡張子から判定します。

対応サービスのアイコンは各サービスの公式ストア掲載画像を使用しています。[Google Keep](https://play.google.com/store/apps/details?id=com.google.android.keep)・[Evernote](https://apps.apple.com/us/app/id281796108)・[Notion](https://apps.apple.com/us/app/id1232780281)・[Apple Notes](https://apps.apple.com/us/app/id1110145109)・[Microsoft OneNote](https://apps.apple.com/us/app/id410395246)。Evernoteと象のロゴはBending Spoons US Inc.の商標です。

### Google Keepの取り込み

`npm run db:migrate` を実行し、`npm run dev:preview` でローカル画面を開きます。「ノートを取り込む」で、Keepを含むGoogle TakeoutのZIPを展開せずに選びます。本文、タイトル、添付、ラベル、チェックリストの完了状態、作成・更新日時、ピン留め、アーカイブ状態が引き継がれます。ゴミ箱のメモは除外されます。[Google Keepのエクスポート手順](https://support.google.com/keep/answer/10017039)

ZIPの保存が完了した後は、途中で画面を閉じたりプロセスが止まったりしても、取り込み履歴の「取り込みを再開」から続行できます。処理中のサーバーが強制終了した場合は、最後の進捗記録から最大5分で再開できます。同じZIPを選んだときは登録済みのメモと添付を再利用し、件数を履歴に表示します。取り込んだメモは既存の部分一致検索とMCPの `search_originals` から探せます。設定済みの意味検索にも追加されます。

ローカルPoCは1件のZIPを単位とし、256 MiB、ZIP内12,000項目、メモJSON 1 MiB、添付1件8 MiBまで扱います。個別ZIP内にメモが参照する添付が含まれている必要があります。実データを本番へ取り込む前に、本番環境の永続ストレージとアップロード上限を確認してください。

### 認証付きのWeb画面

HTTPS環境で `WEB_UI_TOKEN` をWorkerのシークレットに設定すると、トップページでWebアクセストークンを使ってログインできます。MCPの `POC_API_TOKEN` とは別に `openssl rand -hex 32` で生成します。画面は入力したトークンをメモリに持ち、タブの再読み込みや「画面をロック」でログイン画面に戻ります。

`npm run dev:preview` では、`127.0.0.1` のWeb画面でログインを省略します。スマホ向けにローカルHTTPSを用意した場合は、起動時に `--var LOCAL_WEB_PREVIEW_ORIGIN:https://192.168.0.26:8787` のように実際のHTTPSオリジンを指定すると、そのURLのWeb画面でもログインを省略できます。そのURLに接続できる端末から、登録済みの資料を閲覧・編集できます。

同じWi-FiのスマホからHTTPで開く場合は、`.dev.vars` に `WEB_UI_TOKEN` を設定し、MacのWi-Fi IPアドレスを使って起動します。スマホとMacの両方でWebアクセストークンが必要です。

```sh
npm run dev -- --ip 0.0.0.0 --port 8787 --var LOCAL_WEB_HTTP_ORIGIN:http://192.168.0.160:8787
```

Macの有線LAN側のアドレスでも開く場合は、`LOCAL_WEB_HTTP_ORIGIN` に2つのオリジンをカンマ区切りで指定します。

スマホの動作確認でログインを省略する場合は、以下のコマンドで起動します。`127.0.0.1` と `192.168.0.*` のポート `8787` が対象です。これらのURLに接続できる端末は、登録済みの資料を閲覧・編集できます。

```sh
npm run dev -- --ip 0.0.0.0 --port 8787 --var 'LOCAL_WEB_HTTP_PREVIEW_ORIGIN:http://127.0.0.1:8787,http://192.168.0.*:8787'
```

再開には、ZIPの原本を保存したR2と取り込み履歴を記録したD1の両方が必要です。Workerを更新する場合も同じR2とD1を使います。運用環境で架空のZIPの保存・再開まで確認してから、実データを取り込んでください。

### EvernoteとNotionの取り込み

「設定 → インポート」で、書き出したファイルをそのまま指定します。ファイルの送信後は、Keepと同じ履歴から一時停止した取り込みを再開できます。再投入時は、同じノートやページと添付を再利用します。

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

## ChatGPTから使う

1. セットアップCLIで公開した自分のWorkerのHTTPS URLに `/mcp` を付けます。
2. ChatGPT Webの「Plugins」でカスタムMCPサーバーを追加し、そのURLを接続先に入力します。
3. 認証にOAuthを選び、MITAMA POKKEの初期設定で登録した接続用アカウントでログインします。詳細は上のセットアップCLIのMCP案内を参照してください。 [ChatGPTのカスタムMCP接続手順](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

### 検証で確認したこと

- `register_attachment` で6形式のサンプルをChatGPTの会話から登録し、返されたリンクの原本を元のファイルと照合しました。配信先は `FILE_DOWNLOAD_HOSTS` で管理し、既定では `files.oaiusercontent.com` と実機で確認した `sdmntprjapaneast.oaiusercontent.com` を完全一致で許可します。
- 音声・動画はGPT-6.3 Astraで1件ずつ添付して確認しました。Excelは単独での添付を確認しました。
- MCPで受け取る原本の上限は1ファイル8 MiBです。ダウンロードリンクは発行から10分間有効です。リンクを持つ人は期限内に原本を取得できるため、実機検証には架空の資料を使います。

[MCPのファイル入力仕様](https://developers.openai.com/plugins/reference)

## 設計資料

[iPhone・Mac・Windows・Androidの共有メニューから登録する](docs/sharing.md)

[デザインルール](docs/design-rules.md)

[初期調査と設計案](docs/memo-app-handoff.md)
