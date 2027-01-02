# Cloudflareの無料枠

MITAMA POKKEで使うCloudflareサービスの無料枠です。以下は2027年1月2日時点のWorkers Freeプランの情報です。

| サービス | 用途 | 無料枠 |
|---|---|---|
| [Workers](https://developers.cloudflare.com/workers/platform/pricing/) | アプリ本体・API | 1日10万リクエスト。1回の処理あたりCPU時間10ミリ秒 |
| [D1](https://developers.cloudflare.com/d1/platform/pricing/) | メモの管理情報・検索索引 | 保存合計5 GB、1日500万行読み取り、1日10万行書き込み |
| [R2](https://developers.cloudflare.com/r2/pricing/) | 画像・動画などの原本 | Standardストレージの保存容量は合計10 GB。書き込み系は月100万回、読み取り系は月1,000万回 |
| [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) | 画像の説明文生成・検索用ベクトルの作成 | 全モデル合算で1日10,000 Neurons |
| [Queues](https://developers.cloudflare.com/queues/platform/pricing/) | インポートなどのバックグラウンド処理 | 1日1万操作 |
| [Vectorize](https://developers.cloudflare.com/vectorize/platform/pricing/) | 意味検索用の索引 | 保存500万次元、検索・更新で月3,000万次元 |

## 容量と利用回数の目安

- **R2の無料保存容量は合計10 GBです。** 毎月10 GBずつ増やせる枠ではありません。容量は月間の保存量を平均して計算されます。10 GBを1か月間保存すると無料枠を使い切ります。枠はアカウント内のバケットで共有され、Standardストレージに適用されます。R2からのデータ転送は無料です。 [R2の料金](https://developers.cloudflare.com/r2/pricing/)
- **Workers AIは1日10,000 Neuronsです。** 画像の説明文生成と、メモ・画像・検索語などのベクトル化で共通の枠を使います。画像1枚に必要な量は画像や生成文の長さによって変わります。 [Workers AIの料金](https://developers.cloudflare.com/workers-ai/platform/pricing/)
- **Vectorizeは約19,531ベクトルを保存できます。** このアプリの256次元で、ほかにVectorizeを使わない場合の単純計算です。長いメモや動画などは複数のベクトルを使うため、資料の件数とは一致しません。検索と索引の更新は月間の次元数を消費します。 [Vectorizeの料金](https://developers.cloudflare.com/vectorize/platform/pricing/)
- **Queuesは通常、メッセージ1件につき3操作です。** 書き込み・読み取り・削除をそれぞれ数えます。メッセージのサイズや再試行によって操作数は増えます。 [Queuesの料金](https://developers.cloudflare.com/queues/platform/pricing/)

日単位の無料枠はUTC午前0時にリセットされます。日本時間では午前9時です。Workers FreeのD1やWorkers AIは、日単位の上限を超えると処理がエラーになります。R2は利用開始時に登録が必要で、無料枠を超えた利用は課金対象です。 [D1の料金](https://developers.cloudflare.com/d1/platform/pricing/)・[Workers AIの料金](https://developers.cloudflare.com/workers-ai/platform/pricing/)・[R2の開始手順](https://developers.cloudflare.com/r2/get-started/)

Mac上のローカル検証では、D1・R2・Queuesはローカルで動きます。Workers AIを設定した場合の推論はCloudflare側の無料枠を消費します。デプロイ方法によってはVectorizeを使用します。 [技術ガイド](technical-guide-ja.md)
