# Cloudflare free allowances

These are the free allowances for the Cloudflare services used by MITAMA POKKE. The figures below are for the Workers Free plan as of January 2, 2027.

| Service | Purpose | Free allowance |
|---|---|---|
| [Workers](https://developers.cloudflare.com/workers/platform/pricing/) | App and API | 100,000 requests per day and 10 milliseconds of CPU time per invocation |
| [D1](https://developers.cloudflare.com/d1/platform/pricing/) | Note metadata and search indexes | 5 GB total storage, 5 million rows read per day, and 100,000 rows written per day |
| [R2](https://developers.cloudflare.com/r2/pricing/) | Original images, videos, and other files | 10 GB total Standard storage, 1 million Class A operations and 10 million Class B operations per month |
| [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) | Image descriptions and search embeddings | 10,000 Neurons per day shared across models |
| [Queues](https://developers.cloudflare.com/queues/platform/pricing/) | Background jobs such as imports | 10,000 operations per day |
| [Vectorize](https://developers.cloudflare.com/vectorize/platform/pricing/) | Semantic search index | 5 million stored dimensions and 30 million queried dimensions per month |

## Storage and usage examples

- **R2 includes 10 GB of total free storage.** The allowance does not accumulate each month. Storage is calculated as an average over the billing period. Keeping 10 GB for a full month uses the free storage allowance. The allowance is shared across the account's buckets and applies to Standard storage. Data transfer directly from R2 is free. [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- **Workers AI includes 10,000 Neurons per day.** Image descriptions and embeddings for notes, images, and search queries share this allowance. Usage per image depends on the image and the length of the generated description. [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)
- **Vectorize can store about 19,531 vectors.** This is a simple calculation using this app's 256 dimensions and assumes no other Vectorize usage. A long note or video can use multiple vectors, so the vector count does not equal the number of items. Searches and index updates consume the monthly queried-dimensions allowance. [Vectorize pricing](https://developers.cloudflare.com/vectorize/platform/pricing/)
- **Queues normally uses three operations per message.** Each write, read, and delete counts separately. Larger messages and retries increase usage. [Queues pricing](https://developers.cloudflare.com/queues/platform/pricing/)

Daily allowances reset at 00:00 UTC. On Workers Free, D1 and Workers AI operations return errors after their daily limits are reached. R2 requires a subscription setup, and usage above its free allowance is billed. [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) · [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) · [Get started with R2](https://developers.cloudflare.com/r2/get-started/)

During local development, D1, R2, and Queues run locally. When Workers AI is configured, inference uses the Cloudflare allowance. Vectorize is used with some deployment configurations. [Technical guide](technical-guide.md)
