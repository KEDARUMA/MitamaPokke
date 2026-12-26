# AI連携メモアプリ — Codex引き継ぎ

この文書は初期調査時点の記録です。現在の実装範囲と動作確認手順は [README](../README.md) を参照してください。

調査・方針整理日：2026-12-26

## 1. 目的・固定要件

- Google Keepの代替となる自作メモアプリの構築
- ChatGPTからの利用を主軸とし、MCPを介して自然言語によるメモの検索・登録を実現
- テキスト・画像を対象とするマルチモーダルRAG
- Google DeepMindのEmbeddingGemma 2を使用してテキスト・画像を直接ベクトル化し、共通ベクトル空間で検索
- メインのバックエンド・データ保存・ベクトル検索基盤はCloudflare
- 現在契約中のChatGPT Plusを維持し、追加費用をできる限りゼロに抑える
- 動画・音声は現時点で対象外
- Webアプリは補助的な操作画面として利用可能
- 現在は調査・設計段階。実装・環境構築・デプロイは未実施

## 2. 推奨構成（設計案）

```mermaid
flowchart TB
    GPT[ChatGPT Plus]
    SITE[ChatGPT Sites / 個人用MCPプラグイン]
    WEB[補助Webアプリ]
    WORKER[Cloudflare Workers / TypeScript・Hono]
    AI[Workers AI / EmbeddingGemma 2]
    D1[(D1 / メモ・メタデータ)]
    R2[(R2 / 画像)]
    VEC[(Vectorize / ベクトル)]

    GPT <-->|MCP| SITE
    SITE <-->|認証付きHTTPS / REST API| WORKER
    WEB <-->|HTTPS| WORKER
    WORKER <--> AI
    WORKER <--> D1
    WORKER <--> R2
    WORKER <--> VEC
```

### 技術スタック案

| 用途 | 技術 |
|---|---|
| Webフロントエンド | React / TypeScript |
| REST API | Cloudflare Workers / Hono |
| ChatGPT向けMCP | ChatGPT Sites上にホストした個人用MCPプラグイン |
| Embedding | Workers AI: `@cf/google/embeddinggemma-2` |
| メモ・タグ・画像メタデータ | Cloudflare D1（SQLite） |
| 画像実体 | Cloudflare R2 |
| ベクトル検索 | Cloudflare Vectorize |
| 認証 | OAuth等。SitesとCloudflare間の認証はPoCで検証 |
| バージョン管理 | GitHub |

追加の生成LLM APIは原則不要。検索結果の解釈・要約はChatGPTが担当する。

将来的に他のMCPクライアントにも対応する場合は、Cloudflare側にもリモートMCPエンドポイントを追加する案を検討する。ChatGPT Plusのためだけに二重のMCPサーバーを構築する必要はない。

## 3. ChatGPT PlusとMCPの制約

2026-12-26時点の公式ヘルプでは、自前のリモートMCPサーバーをChatGPT Webへ直接接続する完全なMCP対応はBusiness、Enterprise、Edu向け。Plusでの直接接続は前提としない。

一方、ChatGPT Sites上にMCPサーバーをホストし、個人用プラグインとしてChatGPTから利用する方法が公式に案内されている。Sitesを利用できるPlusで、この方式を採用候補とする。

- Sites：MCPツールの公開とCloudflare REST APIの呼び出し
- Cloudflare：ドメインロジック、Embedding、データ保存、検索処理
- アカウントごとの利用可否、外部APIへの認証、実際の読み書き権限は未検証
- 書き込み可能なツールの動作、利用時の確認ダイアログ、外部API接続制限をPoCで検証
- ChatGPT Sites上に画像・メモの永続データを重複保存しない
- APIキー、認証情報はサーバー側のシークレットとして保管し、クライアント、会話、公開リポジトリに露出させない
- 個人専用か複数ユーザー対応か、認証プロバイダーやOAuth方式は未確定

## 4. 機能要件（候補）

### MCPツール

| ツール | 目的 | 優先度 |
|---|---|---|
| `create_note` | テキスト・画像付きメモの登録 | 必須 |
| `search_notes` | テキスト／画像による意味検索 | 必須 |
| `get_note` | 検索結果の詳細取得 | 必須 |
| `update_note` | メモ更新と再インデックス | 次段階 |
| `delete_note` | メモ削除と関連データの整理 | 次段階 |
| `list_notes` | 一覧取得 | 次段階 |
| `list_tags` | タグ一覧取得 | 次段階 |

- MCPツールの引数・戻り値は構造化し、検索結果にはメモID、本文、画像参照、必要なメタデータ等を含める
- 書き込み系には適切なMCPアノテーションを指定し、確認・認可の仕組みを利用する
- ChatGPT添付画像の受け渡しには公式の `_meta["openai/fileParams"]` が候補。SitesホストMCPでの具体的な対応可否は未検証
- 直接の添付ファイル受け渡しができない場合は、認証付きWebアップロード等の方式を検討する

### Web画面（補助）

- Google Keepから移行したいという目的に沿った、メモ一覧、閲覧、手動登録、編集、画像アップロード、検索
- UIデザイン、タグ・ピン留め・アーカイブ等の詳細は未確定
- Google Keepからの既存データ移行（Google Takeout等）については要否・方式を別途確認

### ChatGPTからの操作イメージ

- 「Cloudflareについて調べた内容をメモして」
- 「以前調べた音声対話AIのメモを探して」
- 「このスクリーンショットを登録して」
- 「Embeddingモデルに関するメモを比較表にして」

## 5. Embedding・RAG設計案

### モデル仕様

| 項目 | 値 |
|---|---|
| モデルID | `@cf/google/embeddinggemma-2` |
| 入力 | テキスト・画像・動画・音声、またはその組合せ |
| 今回の対象 | テキスト・画像のみ |
| デフォルト次元 | 768 |
| 選択可能な次元 | 128 / 256 / 512 / 768 |
| コンテキストウィンドウ | 8,192トークン |
| API単価 | $0.0017 / 100万入力トークン（有料枠での公表単価） |

- テキストクエリと画像ベクトルを同一空間で検索可能
- 初期は検索精度を優先して768次元を候補とする
- テキストの検索・文書向けタスクプレフィックスはモデル公式ドキュメントに従う
- 長文はモデル上限に合わせてチャンク分割
- メモ本文、画像ごとに必要なベクトルを生成し、メモID・画像IDと関連付ける
- 画像本体はR2に保存。メモ・画像メタデータはD1に保存
- Vectorizeの検索結果をメモIDで集約し、D1から実データを取得
- ベクトル検索だけで品番・固有名詞などを取り逃さないよう、必要に応じてキーワード検索との併用を検討
- 登録・更新・削除時のD1/R2/Vectorize間の整合性、再処理、失敗時の状態管理を設計時に考慮

## 6. コスト

### Cloudflare無料枠

以下は2026-12-26時点の調査値。実装時に最新公式ドキュメントを再確認すること。

| サービス | 無料枠 |
|---|---|
| Workers | 100,000リクエスト / 日 |
| Workers AI | 10,000 Neurons / 日 |
| D1 | 合計5 GBストレージ、500万行読み取り / 日、10万行書き込み / 日 |
| R2（Standard） | 10 GB-month、Class A 100万回 / 月、Class B 1,000万回 / 月 |
| Vectorize | 保存500万ベクトル次元、検索等3,000万ベクトル次元 / 月 |

VectorizeにはFreeとPaidで異なる割当がある。古い料金ページにPaid限定との記載が残っていたが、2026年12月の新しいVectorize公式料金・変更履歴ではFree対応が確認できる。

無料枠の保存可能ベクトル数（500万次元 ÷ 次元数、切り捨て）：

| 次元 | ベクトル数 |
|---:|---:|
| 768 | 6,510 |
| 512 | 9,765 |
| 256 | 19,531 |
| 128 | 39,062 |

※ メモ件数ではない。1件のメモに本文チャンクや複数画像が含まれると、複数ベクトルになる。原本1 GBのEmbedding費用はテキスト量、画像枚数、モデルの画像トークン化に依存するため、バイト数だけでは確定できない。

無料枠を超える場合、サービスごとの処理停止やPaidプランへの移行・従量料金が生じ得る。Cloudflare Workers Paidの基本料金は月額5ドル（公式価格を再確認）。

### ChatGPT Sites

2027-01-31までホスティング無料。2027-02-01から月間枠超過分を課金する予定。

| プラン | 月間ホスティング枠 |
|---|---:|
| Plus | 125 credits |
| Pro | 375 credits |
| Business | 125 credits / seat |

| 課金対象 | 概算クレジット |
|---|---:|
| ストレージのないSite | 0 / 月 |
| 通信 | 15 / 100,000リクエスト |
| ストレージ利用Site基本料 | 25 / 月 |
| DB保存 | 150 / GiB-month |
| ファイル保存 | 3.75 / GiB-month |
| 独自ドメイン | 25 / 月（ドメイン登録料別） |

Sitesに永続データを保存しない構成であれば、通信のみを想定。125 creditsすべてが使えると仮定すると、約833,333リクエスト / 月が通信費相当の無料枠。ただしMCP呼び出しと課金対象リクエスト数は1対1とは限らない。また全Siteで枠を共有する。

Sitesの作成・編集はChatGPT/Codexの利用枠を消費する。ホスティング枠とは別。

### 想定運用費

- ChatGPT Plusの既存契約料金を除き、個人利用で全サービスの無料枠内なら追加費用0円を目標とする。
- 無料枠内で収まることは保証されないため、登録件数・ベクトル数・API通信量・画像サイズをPoCで測定する。
- 初期段階では不要な有料プランや独自ドメインを契約しない。

## 7. 最優先PoC・受入条件

フル機能のメモアプリに着手する前に、最小構成で以下を検証する方針。

1. Cloudflare Workersの最小限の認証付きREST APIを設計する。
2. ChatGPT Sites上に個人用MCPプラグインを構成し、Plusで利用可能か確認する。
3. ChatGPTの会話からテキストメモを登録し、Cloudflare側で永続化できることを確認する。
4. D1、Workers AI、Vectorizeを用いて、登録済みメモを意味検索できることを確認する。
5. 画像をR2に保存し、EmbeddingGemma 2で直接Embeddingできることを確認する。
6. ChatGPTからのテキストクエリで画像付きメモを検索できることを確認する。
7. ChatGPT添付画像がMCPを通じて登録できるか検証する。難しい場合は認証付きWebアップロード方式を検討する。
8. 認証・書き込み権限・入力検証、データ整合性、無料枠消費量を検証する。
9. 結果をまとめ、必要な設計変更・未確定事項を提示してから本実装の方針を決める。

## 8. Codexへの引き継ぎ事項

- 既存リポジトリへの追加か、新規GitHubリポジトリかは未決定。
- 実装前にユーザーのAGENTS.mdと既存リポジトリを確認すること。
- 「作業開始」「改修開始」等の明示的な開始指示があるまでは実装、ファイル変更、デプロイ、クラウドリソースの作成を行わないこと（ユーザーが定めた開始指示の例外はAGENTS.mdを優先）。
- 不明点を確認し、最小のPoCと最小変更範囲から着手する方針。
- 今回の引き継ぎ文書は設計案であり、記載した技術スタック、UI詳細、認証方式、データモデルなどの提案は未承認。

## 9. 公式参考資料

### OpenAI

- [Connecting custom MCP servers in ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) — カスタムMCP直接接続の対応プラン
- [Hosting a plugin with ChatGPT Sites](https://help.openai.com/en/articles/20001547-hosting-a-plugin-with-chatgpt-sites) — SitesホストMCP・外部API
- [Plugins in ChatGPT](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt) — プラグイン作成・ホスト方式
- [Creating and using ChatGPT Sites](https://help.openai.com/ja-jp/articles/20001339-creating-and-using-chatgpt-sites) — 対応プラン・無料期間・利用制限
- [Sites usage and cost](https://learn.chatgpt.com/docs/sites/usage-and-cost) — ホスティング料金、無料枠、課金開始予定
- [Add custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server) — MCPの読み取り・書き込み
- [Plugins reference](https://developers.openai.com/plugins/reference) — MCPファイル入力、`openai/fileParams`

### Cloudflare

- [EmbeddingGemma 2](https://developers.cloudflare.com/workers-ai/models/embeddinggemma-2/) — モデル仕様・単価・API
- [Workers AI Pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)
- [Workers Pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Vectorize Pricing](https://developers.cloudflare.com/vectorize/platform/pricing/)
- [Vectorize Changelog](https://developers.cloudflare.com/vectorize/platform/changelog/)
- [D1 Pricing](https://developers.cloudflare.com/d1/platform/pricing/)
- [R2 Pricing](https://developers.cloudflare.com/r2/pricing/)
- [Build a Remote MCP server](https://developers.cloudflare.com/agents/model-context-protocol/guides/remote-mcp-server/) — 将来の外部MCPクライアント向け参考
