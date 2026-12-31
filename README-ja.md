<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/mitamapokke-readme-title-dark.svg">
    <img src="assets/mitamapokke-readme-title.svg" alt="MITAMA POKKE" width="336" height="44">
  </picture>
</h1>

![左側に階層ラベル、右側に写真付きのメモ一覧を表示したMITAMA POKKEの画面](assets/readme-library.png)

テキストやファイルを登録し、あとからChatGPTで探して使える個人向けメモアプリです。Google Keepからの移行や、文章・文書・画像・音声・動画の検索に対応しています。

[English](README.md) · [ChatGPT連携](#chatgptから使う) · [Google Keepから移行](#google-keepからメモを移す) · [技術ガイド](docs/technical-guide-ja.md)

## 自分のCloudflareアカウントにデプロイする

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FKEDARUMA%2FMitamaPokke)

1. ボタンを押してGitHubとCloudflareを承認し、自分のCloudflareアカウントを選びます。R2を初めて使う場合は、Cloudflareで有効化します。 [R2の開始条件](https://developers.cloudflare.com/r2/get-started/)
2. デプロイ画面の `INITIAL_SETUP_CODE` に、パスワードマネージャーなどで生成した20〜64文字の初期設定コードを入れます。
3. デプロイ完了後に自分の公開URLを開き、同じ初期設定コードを入力します。専用のIDとパスワードを登録すると、ブラウザーでメモやファイルを登録・検索できます。

ChatGPT連携や端末の共有メニューも使う場合は、[セットアップCLIの手順](docs/technical-guide-ja.md#セットアップcliでデプロイ)に従ってください。

## できること

- **ChatGPTからメモを保存・検索する。** MCPでChatGPTなどにつなげば、「今のをメモして」「メモから旅行のアイデアを検索して」と頼めます。
- **形式を問わずファイルを添付する。** サイズ上限の範囲で原本を添付でき、対応する画像・動画・音楽などの音声ファイルはアプリ内でプレビューできます。
- **内容や意味で探す。** RAG検索で、言い回しが違うメモや対応形式の画像・動画を内容から探せます。ファイル名に書かれていなくても、「赤い花」のような言葉で検索できます。
- **メモの書式を整える。** プレーンテキスト、Markdown、HTMLで書けます。MarkdownとHTMLには書式ツールバーがあります。
- **アプリとしてインストールする。** MITAMA POKKEはPWA対応のWebアプリです。対応ブラウザーでインストールすると、ホーム画面やアプリ一覧から起動できます。
- **共有メニューからメモを投稿する。** 端末の共有に対応するアプリから、テキスト・リンク・写真・ファイルを送れます。Windows・AndroidではインストールしたWebアプリ、iPhone・MacではMITAMA POKKEのショートカットを使います。 [端末からの共有手順](docs/sharing.md)
- **自分のCloudflareアカウントで使う。** テキスト中心のメモ約3,000件は、個人利用で無料枠に収めるための目安です。実際の利用量は、添付の容量や検索・索引作成の頻度で変わります。 [Cloudflareの料金と無料枠](https://developers.cloudflare.com/workers/platform/pricing/)

### メモ編集と添付プレビュー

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
