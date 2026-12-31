# 端末の共有メニューから登録する

URLや文章はメモとして保存します。写真・PDFなどは共有元アプリが渡したファイルを保存します。接続先には端末のブラウザーから開ける、信頼された証明書付きのHTTPS版MITAMA POKKEを使います。

## 新しくcloneした場合

[Cloudflareのセットアップ](../README-ja.md#自分のcloudflareアカウントにデプロイする)を自分のアカウントで実行し、表示された自分の公開URLを使います。Windows・AndroidのWebアプリは、そのURLからインストールすると、同じ環境に共有内容を保存します。Mac・iPhoneのショートカットは、自分の環境で `npm run setup:cloudflare -- --iphone-share` を実行して生成します。他の利用者の `.shortcut` や `.wrangler/cloudflare-setup/` は流用しないでください。

## 端末ごとのブラウザーと共有方法

| 端末 | アプリ化に使うブラウザー | 共有メニューから送る方法 |
| --- | --- | --- |
| Mac・iPhone | 指定なし。Webアプリ化に対応するブラウザーを使えます。 | 「MITAMA POKKEに送る」ショートカットを使います。 |
| Windows | Microsoft Edge限定 | Edgeでインストールした「MITAMA POKKE」を選びます。 |
| Android | Google Chrome限定 | Chromeでインストールした「MITAMA POKKE」を選びます。 |

## iPhone

### Cloudflare Accessを使う公開版

新しくcloneした場合は、iCloudにログイン済みのMacで、自分のCloudflareアカウントを使って実行します。すでに同じフォルダーから公開している場合も、同じコマンドで共有を追加できます。

```sh
npm ci
npm run setup:cloudflare -- --iphone-share
```

`--iphone-share` を付けると、ログイン中のCloudflareアカウントでWorkerの公開URLを確認します。保存済みの接続先と一致した場合に、登録専用の認証を設定し、URLと認証情報が入ったショートカットを生成します。Appleの署名サービスには、認証情報を含むショートカットが送信されます。生成ファイルと認証情報はGit管理外の `.wrangler/cloudflare-setup/iphone-sharing/` に保存されます。生成したファイルは自分の端末で使い、リポジトリへの登録や第三者への配布は避けてください。

1. ターミナルに表示された「MITAMA POKKEに送る.shortcut」を自分のiPhoneにAirDropします。iPhoneで開いて追加し、同名の確認が出たら「置き換え」を選びます。
2. iPhoneまたはMacで共有ボタンを押し、「MITAMA POKKEに送る」を開きます。URL・文章と写真・ファイルが自動で判定され、ブラウザーのメモ編集画面が開きます。
3. 「メモ」画面で本文の形式を選び、本文と、その下のラベル欄を入力して「保存」を押します。ラベルは空欄のままでも保存でき、指定する場合は `#仕事 #資料` のように入力します。共有したURLやファイルも1件のメモにまとまり、保存後はメモが開きます。名前が渡されない画像には「共有画像.jpg」などの名前が付きます。

ブラウザーのログインが切れていたら、共有メモの画面に出る「ログイン」を押します。同じタブでログインを完了すると、共有メモの入力に戻れます。共有内容の有効期限は送信から30分です。

ショートカットから送れるファイルは1件100 MBまでです。上限を超えるファイルはブラウザー版でメモに添付できます。 [Cloudflare Workersのリクエスト上限](https://developers.cloudflare.com/workers/platform/limits/#request-and-response-limits)

公開版のショートカットはHTTPSの `POST /api/share/iphone` に送信します。このパスに割り当てたCloudflare Accessのサービストークンと、Workerの `IPHONE_SHARE_INGEST_TOKEN` の両方を使います。サービストークンの有効期間は1年です。署名だけが失敗した場合は、同じオプションで再実行すると保存済みの認証情報を再利用します。 [Appleのショートカット署名](https://support.apple.com/guide/shortcuts-mac/apd455c82f02/mac)

### ローカル版

1. `.dev.vars` に `SHARE_INGEST_TOKEN` を設定してローカルのMITAMA POKKEを起動します。値は他のトークンと分け、`openssl rand -hex 32` などで作ります。この設定値を削除または変更して起動し直すと、古いトークンは使えなくなります。
2. iPhoneの「ショートカット」で「MITAMA POKKEに送る」を新規作成します。詳細で「共有シートに表示」をオンにし、受け取る種類を「URL」「テキスト」「イメージ」「PDF」「ファイル」に設定します。
3. 「メニューから選択」で「URL・文章」と「写真・ファイル」の2項目を作ります。両方とも、接続先の末尾に `/api/share` を付けたURLに「URLの内容を取得」で `POST` します。ヘッダ `Authorization` の値は `Bearer ` に続けて `SHARE_INGEST_TOKEN` の値を入力します。
4. 「URL・文章」では共有された入力をテキストに変換し、「URLの内容を取得」の「本文を要求」を「JSON」にします。キー `text` の値に変換したテキストを設定します。
5. 「写真・ファイル」では「各項目を繰り返す」の入力に「ショートカットの入力」を指定します。繰り返しの中で、項目の「名前」を取り出し、「URLエンコード」の結果をヘッダ `X-File-Name` の値にします。「本文を要求」を「ファイル」に変え、繰り返し項目をそのまま指定します。ファイル拡張子が取得できる場合は、名前に拡張子を含めます。
6. APIから `id` が返った場合にだけ保存成功として扱います。`error` が返ったときはその内容を表示する設定にすると、接続先やファイルの上限を確認できます。

登録専用トークンで使えるのは、HTTPSの `POST /api/share` だけです。端末に作成したショートカットにはトークンが含まれるので、そのショートカットを書き出して共有する場合は先にトークンを外します。

[共有シートにショートカットを表示する](https://support.apple.com/ja-jp/guide/shortcuts/apd163eb9f95/ios) · [ショートカットからAPIに送る](https://support.apple.com/en-lamr/guide/shortcuts/apd58d46713f/ios)

## Windows

> **注意** Windowsの共有メニューからMITAMA POKKEに送るには、Microsoft Edgeでインストールしてください。Edge以外のブラウザーでインストールした場合、この共有機能は利用できません。

1. Microsoft EdgeでHTTPS版のMITAMA POKKEを開いてログインし、アプリとしてインストールします。インストール後、MITAMA POKKEを一度開きます。 [EdgeでWebアプリをインストールする](https://learn.microsoft.com/ja-jp/microsoft-edge/progressive-web-apps/ux#installing-a-pwa)
2. エクスプローラーでファイルを選んで「共有」を開くか、URLや文章を渡せるアプリからWindowsの共有を開き、「MITAMA POKKE」を選びます。 [Windowsの共有先登録](https://learn.microsoft.com/ja-jp/windows/apps/develop/windows-integration/integrate-sharesheet-receive#implement-share-target-for-progressive-web-apps-pwas)
3. 「メモを保存」で本文やラベルを入力し、残したい添付を確認して保存します。受け取ったURL・文章と添付は1件のメモになります。保存後は一覧に戻ります。

保存前の共有内容は、同じEdgeプロファイルの端末内に24時間保持されます。ログイン画面が開いたら、同じタブでログインを完了すると共有メモへ戻ります。添付は1件のメモに12ファイルまで登録できます。

## Android

1. Android版Google ChromeでHTTPS版のMITAMA POKKEを開き、ログインします。メモ一覧が表示されたら、Chromeのメニューで「ホーム画面に追加」から「インストール」を選び、作成されたアプリを一度開きます。 [Androidで共有先として登録する条件](https://developer.chrome.com/docs/capabilities/web-apis/web-share-target#register-your-app-as-a-share-target)
2. URL、選択した文章、写真、ファイルなどを共有するアプリで「共有」を開き、`MITAMA POKKE` を選びます。
3. 「メモを保存」で本文と任意のラベルを入力し、残したい添付を確認して保存します。共有された内容を1件のメモにまとめて、一覧に戻ります。

共有内容は端末内で最長24時間保持されます。ログイン画面が表示された場合は、その画面でログインすると共有メモに戻ります。添付は1件のメモに12ファイルまでで、1ファイルの容量はサーバーの設定に従います。
