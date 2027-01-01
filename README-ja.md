<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/mitamapokke-readme-title-dark.svg">
    <img src="assets/mitamapokke-readme-title.svg" alt="MITAMA POKKE" width="336" height="44">
  </picture>
</h1>

<h2 align="center">ChatGPTでメモを残し、写真や動画まで言葉で探せる</h2>

<p align="center">自分のCloudflareで使う、AIファーストな個人向けメモアプリ。</p>

<p align="center">
  <img src="assets/readme-library.png" width="880" alt="階層ラベルと写真付きのメモ一覧を表示したMITAMA POKKEの画面">
</p>

<p align="center">
  <a href="https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FKEDARUMA%2FMitamaPokke"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare"></a>
</p>

<p align="center">
  <a href="#自分のcloudflareアカウントにデプロイする">導入手順</a> ·
  <a href="#chatgptから使う">ChatGPT連携</a> ·
  <a href="#google-keepからメモを移す">Google Keepから移行</a> ·
  <a href="docs/technical-guide-ja.md">技術ガイド</a> ·
  <a href="README.md" lang="en">English</a>
</p>

[![GitHubの最新リリース](https://img.shields.io/github/v/release/KEDARUMA/MitamaPokke?sort=date&logo=github&color=225840)](https://github.com/KEDARUMA/MitamaPokke/releases/latest)
[![GitHubのスター数](https://img.shields.io/github/stars/KEDARUMA/MitamaPokke?logo=github)](https://github.com/KEDARUMA/MitamaPokke/stargazers)
[![GitHubのフォーク数](https://img.shields.io/github/forks/KEDARUMA/MitamaPokke?logo=github)](https://github.com/KEDARUMA/MitamaPokke/forks)
[![未解決のGitHub Issue数](https://img.shields.io/github/issues/KEDARUMA/MitamaPokke?logo=github)](https://github.com/KEDARUMA/MitamaPokke/issues)

[![Cloudflare Workersで動作](https://img.shields.io/badge/Cloudflare-Workers-f38020?logo=cloudflare&logoColor=white)](#自分のcloudflareアカウントにデプロイする)
[![MCPでChatGPTと連携](https://img.shields.io/badge/ChatGPT-MCP-225840)](#chatgptから使う)
[![インストールできるWebアプリ](https://img.shields.io/badge/Web%20app-PWA-225840)](#あらゆる端末に対応)
[![5言語に対応](https://img.shields.io/badge/Languages-5-225840)](#表示言語)

## AIファーストなメモアプリ

ChatGPTなどのMCP対応チャットで「今のをメモして」「メモから旅行の計画を検索して」と頼めます。 [ChatGPTとの連携手順](#chatgptから使う)

## どんなデータでも放り込める

メモはプレーンテキスト、Markdown、HTMLで書けます。添付ファイルはサイズ上限の範囲で形式を問わず保存でき、対応する画像・動画・音楽はその場でプレビューできます。

## 曖昧なキーワードで画像・動画・音楽まで検索

RAG検索でメモや対応形式のファイルを内容から探せます。ファイル名を思い出せなくても、「2026年9月の領収書」「夕日のビーチ」「女性ボーカルのジャズ」のように検索できます。 [音声・動画の対応形式](docs/technical-guide-ja.md#音声動画の内容検索)

## あらゆる端末に対応

ブラウザーで開けるPWAです。対応ブラウザーからインストールすれば、ホーム画面やアプリ一覧から起動できます。

Android・WindowsはインストールしたWebアプリ、iPhone・Macはショートカットを使い、端末の共有に対応するアプリからメモを投稿できます。 [端末からの共有手順](docs/sharing.md)

## 自分専用のメモ基盤

メモや添付の保存先は、自分のCloudflareアカウントです。テキスト中心のメモ約1,000件なら、無料枠で使う目安になります。添付容量や検索・索引作成の頻度によって利用量は変わります。 [Cloudflareの料金と無料枠](https://developers.cloudflare.com/workers/platform/pricing/)

利用にはCloudflareアカウントが必要です。アカウントを用意したら、[導入手順](#自分のcloudflareアカウントにデプロイする)に沿って始められます。

## 自分のCloudflareアカウントにデプロイする

1. 冒頭の **Deploy to Cloudflare** ボタンを押し、GitHubとCloudflareを承認して、自分のCloudflareアカウントを選びます。R2を初めて使う場合は、Cloudflareで有効化します。 [R2の開始条件](https://developers.cloudflare.com/r2/get-started/)
2. デプロイ画面の `INITIAL_SETUP_CODE` に、パスワードマネージャーなどで生成した20〜64文字の初期設定コードを入れます。
3. デプロイ完了後に自分の公開URLを開き、同じ初期設定コードを入力します。専用のIDとパスワードを登録すると、ブラウザーでメモやファイルを登録・検索できます。

ChatGPT連携や端末の共有メニューも使う場合は、[セットアップCLIの手順](docs/technical-guide-ja.md#セットアップcliでデプロイ)に従ってください。

## メモ編集と添付プレビュー

<img src="assets/readme-note-editor.png" alt="グラフを貼り付けたMarkdownメモの編集画面" width="520">

![再生速度やスキップを操作できる動画プレビュー](assets/readme-video-preview.png)

![赤いダリアの写真を表示したアプリ内プレビュー](assets/readme-image-preview.png)

## MITAMA POKKEを作った理由

Google Keepを使っていて、いくつか不便に感じることがありました。無料の個人用GoogleアカウントではMCP経由でChatGPTにつなげられず、添付できるファイル形式も限られるので、別の場所にファイルを保存する手間がかかりました。検索は文字列の部分一致なので、言い回しが少し違うだけで見つからないことがあります。書式の選択肢が少なく、長いメモを整理するのにも苦労しました。

こうした不便を一つのアプリで解消したくて、MITAMA POKKEを作りました。会話やファイルを見つけたその場でメモに残し、読みやすく整え、元の言い回しを忘れても探し出せるようにしたかったからです。

## ChatGPTから使う

1. セットアップCLIで公開した自分のWorkerのHTTPS URLに `/mcp` を付けます。
2. ChatGPT Webの「Plugins」でカスタムMCPサーバーを追加し、そのURLを接続先に入力します。
3. 認証にOAuthを選び、MITAMA POKKEの初期設定で登録した接続用アカウントでログインします。詳しくは [MCPのログインとOAuthの設定](docs/technical-guide-ja.md#mcpと外部api)を参照してください。 [ChatGPTのカスタムMCP接続手順](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

## Google Keepからメモを移す

Google TakeoutでKeepのメモを書き出します。MITAMA POKKEの「設定 → インポート」でZIPを展開せず選ぶと、タイトル、本文、添付、ラベル、チェックリストの状態を引き継げます。詳しい条件やほかのアプリからの移行は [取り込み手順](docs/technical-guide-ja.md#google-keepの取り込み)を参照してください。

## 表示言語

WebアプリとChatGPTの検索ウィジェットは、初期表示が英語です。日本語、英語、中国語（簡体字）、ヒンディー語、スペイン語を選べます。Webアプリでは「設定 → 表示言語」で選び、同じブラウザーに保存します。ウィジェットは画面上部で選び、ChatGPTがブラウザーへの保存を許可する場合は次回も同じ言語を使います。

- iPhone・Macショートカットの初期設定も英語です。表示言語を変えるには、[希望の言語で生成してインストール](docs/technical-guide-ja.md#端末から共有する)します。
- MITAMA POKKEの共有メモ画面は、Webアプリの「設定 → 表示言語」に従います。初期表示は英語です。
- 端末の共有メニュー自体は、端末の言語設定に従います。
