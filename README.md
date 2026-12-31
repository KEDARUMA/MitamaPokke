# MITAMA POKKE

[日本語](README-ja.md)

MITAMA POKKE is a personal library for saving notes and files and finding them later in ChatGPT. It supports imports from Google Keep and search across text, documents, images, audio, and video.

## Why I built MITAMA POKKE

I used Google Keep to collect notes, but four things kept getting in the way. I couldn’t connect it to ChatGPT through MCP with a free personal Google account. Keep accepted only a few kinds of attachments, so I had to store some files elsewhere. A small difference in wording could make a note hard to find with substring search. The limited formatting also made longer notes hard to organize.

I built MITAMA POKKE to solve those problems in one app. I wanted to capture a conversation or a file where I found it, format it as a note, and find it again even when I couldn’t remember the exact words.

## What you can do

- **Save and find notes from ChatGPT.** Connect an MCP client such as ChatGPT and say “Save what we just discussed as a note” or “Search my notes for ideas about my trip.”
- **Keep your original attachments.** Attach files of any type within the upload size limits. Preview supported images, videos, and audio files in the app.
- **Search by meaning.** Use semantic search (RAG) to find notes with different wording and search supported images and videos by their content. Try “red flowers” even if the filename never mentions flowers.
- **Format your notes.** Write in plain text, Markdown, or HTML, with a formatting toolbar for Markdown and HTML.
- **Install it as an app.** The web app is a PWA. Install it from a compatible browser to launch it like a native app.
- **Save from your device’s share menu.** Send text, links, photos, and files from apps that support system sharing. Use the installed web app on Windows or Android, or the MITAMA POKKE shortcut on iPhone or Mac. [Device sharing guide](docs/sharing.md)
- **Run it on your own Cloudflare account.** For personal use, about 3,000 mostly text notes is a planning estimate for staying within the free allowances. Actual usage depends on attachment sizes and how often you search and index content. [Cloudflare pricing and free allowances](https://developers.cloudflare.com/workers/platform/pricing/)

## Display language

The web app, ChatGPT search widget, and generated iPhone and Mac shortcut default to English. They support English, Japanese, Simplified Chinese, Hindi, and Spanish.

- In the web app, choose a language under **Settings → Language**. The selection is saved in your browser.
- In the search widget, choose a language above the results. ChatGPT’s storage settings determine whether the widget can remember your selection.
- For the setup CLI, run `npm run setup:cloudflare` for English or `npm run setup:cloudflare-ja` for Japanese.
- For the iPhone and Mac shortcut, add `--shortcut-language` when generating it. The supported codes are `en`, `ja`, `zh-Hans`, `hi`, and `es`.
- To change the language of an installed shortcut, generate it again with your preferred language and install it on your device.
- The MITAMA POKKE shared note screen uses the web app’s **Settings → Language** selection and defaults to English.
- The device’s share menu uses the device language settings.

## How it works

Files registered through MCP and the HTTP API are stored in R2 and retrieved through expiring links. D1 tracks indexing status. Text search returns matching passages and links to the originals. The text reader supports UTF-8 and UTF-16 with a byte order mark.

The browser’s local preview supports file registration and search. The [Japanese README](README-ja.md) records validation in ChatGPT with original text, image, audio, video, PDF, and Excel files. Workers AI enables semantic search for related content and paraphrased queries.

## Deploy to your Cloudflare account

### Deploy from your browser

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FKEDARUMA%2FMitamaPokke)

1. Select the button, authorize GitHub and Cloudflare, and choose your own Cloudflare account. If you are new to R2, enable it in Cloudflare. [Get started with R2](https://developers.cloudflare.com/r2/get-started/)
2. Enter a private 20- to 64-character `INITIAL_SETUP_CODE` in the deployment form. A password manager can generate it. Cloudflare provisions your Worker, D1 database, R2 bucket, and queue, then initializes the database.
3. Open your Worker URL and enter the same setup code. Register an ID and password to start saving and searching notes and files in your browser.

This deployment uses Workers AI for embeddings and D1 for semantic search. For ChatGPT MCP integration or device shortcuts, use the setup CLI below.

### Deploy with the setup CLI

Create a Cloudflare account, verify your email, and add a payment card. Install Node.js 24 or later and run the following from the cloned repository.

```sh
npm ci
npm run setup:cloudflare
```

1. Press Enter when the setup asks to open the browser. Enter the code shown in the terminal, authorize access to your Cloudflare account, and select a deployment account. The account email becomes the MITAMA POKKE owner.
2. If R2 or Zero Trust Free needs activation, open the Cloudflare activation page from the prompt and review its terms and usage charges. If Cloudflare requires a paid plan, press Ctrl+C to exit. [Enable R2](https://developers.cloudflare.com/r2/get-started/) · [Set up Zero Trust](https://developers.cloudflare.com/cloudflare-one/setup/)
3. The script creates and connects the D1, R2, Vectorize, and Workers AI resources, then deploys the Worker. Choose a `workers.dev` name if prompted. Setup configures owner-only web sign-in and Managed OAuth for MCP and the external API.
4. Open the deployed URL, sign in with the same permitted Cloudflare email, and enter the single-use setup code. Choose the web sign-in method. A Cloudflare sign-in opens the library. Choosing a dedicated ID and password prompts you to register them for future visits.

The web sign-in supports Cloudflare, Google, Google Workspace, GitHub, Microsoft Entra ID, Facebook, LinkedIn, Okta, and OneLogin. To add a provider, register it under **Integrations → Identity providers** in Cloudflare Zero Trust and run setup again. You can link an account whose email differs from the Cloudflare administrator’s email. [Cloudflare identity providers](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/)

Vectorize and Access propagation can take up to five minutes per step. The CLI shows what it is waiting for and the time remaining. Press Ctrl+C to interrupt. Run `npm run setup:cloudflare` again from the same folder to resume. To update, pull the latest code first. The CLI reuses your public URL and storage, applies pending D1 migrations, and updates the Worker if the app or authentication settings changed. Run `npm run setup:cloudflare -- --reauthenticate` if authentication expires. Setup state and secrets are kept in the Git-ignored `.wrangler/cloudflare-setup/` folder.

For an existing deployment, rerun setup to update web sign-in and Managed OAuth while keeping the D1 data. Registered owners keep their Cloudflare sign-in. To choose a different method, see [Reset setup](#reset-setup).

### MCP and external API

Use `/mcp` on the deployed URL for MCP and `/api/…` for the external API. Sign in to MCP with the provider registered during web setup. If you chose an ID and password for the web, use the Cloudflare setup account for MCP. The external API also uses the setup account.

Keep the setup CLI open while you finish web setup so that it can apply the chosen provider to MCP. If you close it earlier, run setup again after registration. On existing deployments, rerun setup and reconnect the MCP client to pick up authentication changes. If an existing OAuth sign-in fails for MCP, sign in to the web app with the registered provider before reconnecting.

If a Managed OAuth client supplies an HTTPS callback URL, provide it on the initial run. Repeat the option for additional callback URLs. For an existing deployment, add callbacks in the Managed OAuth settings for the matching application in Cloudflare Access. [Managed OAuth](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/)

```sh
npm run setup:cloudflare -- --redirect-uri https://client.example.com/oauth/callback
```

### Sharing from a device

On a Mac signed in to iCloud, generate a shortcut for your deployment. Use the default command for an English shortcut or specify a language explicitly.

```sh
npm run setup:cloudflare -- --iphone-share
npm run setup:cloudflare -- --iphone-share --shortcut-language es
```

Transfer the signed file to your own iPhone or install it in Shortcuts on your Mac. It contains your deployment URL and dedicated sharing credentials. Windows and Android use the installed web app’s sharing integration. [Device sharing guide in Japanese](docs/sharing.md)

### Deploy manually

1. Run `npm ci`. Enable Zero Trust on your Cloudflare account. Copy `wrangler.self-hosted.example.jsonc` to `wrangler.self-hosted.jsonc` and set the account ID and the D1 and R2 resources you created. Create a 256-dimensional cosine Vectorize index and an `original_id` string metadata index. [Vectorize setup](#vectorize-in-production)
2. Create `.dev.vars.self-hosted.json` with these secret names. Generate the setup code and download signing key independently with `openssl rand -hex 32`. Use the account ID and a Workers AI token from the same Cloudflare account.

   ```json
   {
     "ACCESS_OWNER_EMAIL": "owner@example.com",
     "INITIAL_SETUP_CODE": "your generated 64-character hex code",
     "DOWNLOAD_SIGNING_KEY": "your independently generated 64-character hex key",
     "WORKERS_AI_ACCOUNT_ID": "your Cloudflare account ID",
     "WORKERS_AI_API_TOKEN": "your Workers AI API token"
   }
   ```

3. Apply the migrations and deploy with Wrangler.

   ```sh
   npx wrangler d1 migrations apply DB --remote --config wrangler.self-hosted.jsonc
   npx wrangler deploy --config wrangler.self-hosted.jsonc --secrets-file .dev.vars.self-hosted.json
   ```

4. Create a self-hosted Cloudflare Access application for your public hostname. Choose the sign-in method and allow only the email in `ACCESS_OWNER_EMAIL`. Enable Managed OAuth and register the callback URLs for MCP and API clients. Set a path-level Bypass for `/files/*` so clients can retrieve expiring attachment links. The Worker verifies their signature and expiration. [Protect a Worker](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) · [Access path precedence](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/)
5. Open the public URL, authenticate as the owner, and enter the single-use code at `/setup`. After registration, `/setup` returns `404`. Use the deployed URL for the library.

Use OAuth-capable clients for `/mcp` and `/api/…` in Access-protected deployments. Replace any legacy fixed-token shortcuts that call those endpoints with an OAuth-capable client.

### Reset setup

An incorrect code can be retried without consuming it. If the connection drops after submission, reopen the top-level URL. The library opens if registration completed, or you can retry at `/setup`.

For a deployment created with the setup CLI, run the following to issue a new code.

```sh
npm run setup:cloudflare -- --reset-setup
```

For a manual deployment, deploy a version that supports reset, apply migrations to the target D1 database, and run the reset from a machine that can administer that Cloudflare account. Use `--remote` for production D1 or `--local` for the local D1 described by the specified config.

```sh
node scripts/reset-setup.mjs --remote --config wrangler.self-hosted.jsonc
```

Sign in with the same permitted account and use the new code at `/setup`. Setup CLI deployments let you select the sign-in method again. The old code and MITAMA POKKE sessions expire. Notes, attachments, and search indexes are preserved. Rerun the reset command if you need to issue another code.

## Run locally

The web app uses React and HeroUI. The Worker serves the compiled JavaScript and CSS from the same origin. Install Node.js 24 or later and npm.

```sh
npm ci
npm test
npm run build
```

Copy `.dev.vars.local.example` to `.dev.vars` and set `DOWNLOAD_SIGNING_KEY`. To use the API directly, set `POC_API_TOKEN` to a separate value. Use `openssl rand -hex 32` to generate each value.

```sh
npm run db:migrate
npm run dev:preview
```

Open the local preview in Edge and use **New item** to add a note or file. Use the search box to look for text. The library and results offer card and list layouts. You can sort by modification date, creation date, name, label, file type, or size. Items with multiple labels use their first label in alphabetical order for sorting. Trashed items can be restored from **Trash** in the sidebar. [Local preview](http://127.0.0.1:8787/)

Notes support plain text, Markdown, and HTML. The file tab can also import UTF-8 Markdown and HTML as notes. You can attach PNG, JPEG, or WebP images alongside their source text. Select the directory containing the document under **Image folder** to preserve relative paths in subfolders. The app loads included images from relative paths and skips remote images. Semantic image matches can show related notes.

The **File** tab and drag-and-drop in the editor accept files up to 300 MB each, including ZIP files. Set the limit at startup in decimal megabytes or disable the app’s limit.

```sh
npm run dev:preview -- --var WEB_UPLOAD_LIMIT_MB:500
npm run dev:preview -- --var WEB_UPLOAD_LIMIT_MB:unlimited
```

New and existing notes use the same editor. Markdown and HTML have a formatting toolbar. Enter labels such as `#work #1234` below the note to filter the library. Updating a note keeps its ID and attachments and updates searchable text. Download the original from the item menu.

### Call the HTTP API

Run `npm run dev` for the API without the local preview configuration. Set `MITAMAPOKKE_TOKEN` to your API token in a separate terminal.

```sh
printf 'MITAMA POKKE sample note\n' |
  curl --fail-with-body --silent --show-error \
    -H "Authorization: Bearer ${MITAMAPOKKE_TOKEN}" \
    -H 'Content-Type: text/plain' \
    -H 'X-File-Name: sample.txt' \
    --data-binary @- http://127.0.0.1:8787/api/files
```

Use the returned `downloadUrl` to retrieve the original. Wrangler emulates R2 and D1 locally.

### Indexing and text search

Set `MITAMAPOKKE_FILE_ID` to the returned `id`.

```sh
curl --fail-with-body --silent --show-error \
  -H "Authorization: Bearer ${MITAMAPOKKE_TOKEN}" \
  "http://127.0.0.1:8787/api/files/${MITAMAPOKKE_FILE_ID}/index"

curl --fail-with-body --silent --show-error \
  -H "Authorization: Bearer ${MITAMAPOKKE_TOKEN}" \
  -H 'Content-Type: application/json' \
  --data '{"query":"sample note"}' http://127.0.0.1:8787/api/search
```

The `indexStatus` can be `pending`, `processing`, `indexed`, `skipped`, or `failed`. An original without a recorded state returns `not_indexed`. If D1 is unavailable, the API returns `unavailable`. Send an authenticated `POST` to `/api/files/{id}/index` to index an existing file or retry a failed job. Interrupted jobs can be retried after five minutes. In MCP, use `get_original` to check status and `search_originals` to search.

### Workers AI semantic search

Set `WORKERS_AI_ACCOUNT_ID` and `WORKERS_AI_API_TOKEN` in `.dev.vars` to credentials for your own Cloudflare account. Run `npm run db:migrate` and `npm run dev:preview`. [Cloudflare Workers AI REST API guide](https://developers.cloudflare.com/workers-ai/get-started/rest-api/)

The app updates the index when content is added or edited. `@cf/google/embeddinggemma-2` embeds text and images, and `@cf/google/gemma-4-26b-a4b-it` extracts descriptions and visible text from PNG, JPEG, and WebP images. D1 stores text, embeddings, and processing status. R2 stores originals. Inference counts toward Cloudflare usage.

Use `text` for substring search across filenames, labels, content, and descriptions, `semantic` for semantic search, or `hybrid` for both. The HTTP API and MCP accept the same `mode`. When omitted, environments with Workers AI use `hybrid`, and standard local environments use `text`. If inference fails during a hybrid search, the API returns text matches with a failure status. The cosine thresholds start at 0.68 for text and 0.64 for images, based on sample Japanese notes and images.

For an existing local environment, apply migrations and open **Settings → Search index → Build or retry** to process unindexed items. Use the retry button on an item or attachment, or send an authenticated `POST /api/files/{id}/index`. D1 tracks pending and failed work so you can retry with the original already stored.

### Vectorize in production

Bind `VECTORIZE` to the Worker to select nearby candidates from Vectorize and check each item’s visibility and latest passages in D1. Keep the embeddings in D1 for synchronization retries and for local semantic search without a Vectorize binding.

Deployments created with the setup CLI use the destination saved in `.wrangler/cloudflare-setup/`. For a manual deployment, use the same `wrangler.self-hosted.jsonc` you originally deployed with.

To create an index for a new Cloudflare environment, follow these steps.

1. For a new environment, create the index and metadata index in the same Cloudflare account as the production Worker.

   ```sh
   npx wrangler vectorize create mitamapokke-semantic --dimensions=256 --metric=cosine
   npx wrangler vectorize create-metadata-index mitamapokke-semantic --property-name=original_id --type=string
   ```

2. Apply production D1 migrations and merge these settings into the production Wrangler configuration alongside the existing D1 and R2 bindings. Deploy the Worker.

   ```jsonc
   "vectorize": [{ "binding": "VECTORIZE", "index_name": "mitamapokke-semantic" }],
   "triggers": { "crons": ["* * * * *"] },
   "vars": { "VECTORIZE_READS": "0" }
   ```

3. Each scheduled run syncs up to 64 vectors from D1, including existing embeddings. Run the following query in production D1. When the count reaches zero, wait a few seconds for propagation, set `VECTORIZE_READS` to `"1"`, and redeploy.

   ```sql
   SELECT count(*) AS pending_vectors
   FROM semantic_passages AS passage
   JOIN semantic_index AS state ON state.original_id = passage.original_id
   WHERE passage.vector_synced = 0 AND state.state = 'indexed';
   ```

After an item is added or edited, later scheduled runs sync its new embeddings. Search selects similar passages by type and can fetch more candidates when the results are dominated by a few items or by items in the trash. Result counts may be below ten when Vectorize query or filter limits are reached.

### Search audio and video by content

MITAMA POKKE sends each original to EmbeddingGemma 2 in Cloudflare Workers AI and indexes the file as a whole. Try searches such as “piano music” or “a video of a waterfall.” Open an attachment from the results to play it from the beginning in the existing preview.

The initial scope is uncompressed PCM WAV up to four minutes and standard MP4 with a video track and readable duration up to 45 seconds. Both formats have an 8 MiB limit. Reindex existing files under **Settings → Search index → Build or retry**. You can still search other files by name and other metadata.

This feature uses the existing Worker and queue. It can run on Workers Free within the free allowances for the services it uses, including Workers AI, R2, and Vectorize.

### Search PDF and Excel by location

Set `DOCUMENT_API_TOKEN` to a separate random value in `.dev.vars` and configure Workers AI. Create a Python virtual environment, install the local extraction dependencies, and run `npm run db:migrate`. Start `npm run dev:documents` and `npm run dev:preview` in separate terminals.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r scripts/document-requirements.txt
```

The local service reads the PDF text layer page by page. For `.xlsx` it uses the first data row as column headers when it contains only text, and cached calculation results for formula cells. It sends the extracted text to EmbeddingGemma 2. Search results include `location.page` for PDFs or `location.sheetName` and `location.cellRange` for spreadsheets. Use an authenticated `POST /api/files/{id}/index` to reindex a registered file. The proof of concept supports files up to 8 MiB, PDFs with text layers up to 50 pages, and workbooks with up to 500 rows total and 80 columns per row.

### Import notes from other apps

Use **Settings → Import**, choose an export file, then select **Import**. ZIP detection looks for Google Keep note JSON, Notion page and database IDs or split archives, OneNote section headers, and Apple Notes PDF metadata. When the source is unclear or mixed, select the source from the import history and reuse the uploaded archive. Standalone ENEX, Markdown, PDF, and OneNote files are identified by extension.

- **Google Keep.** Upload the ZIP from Google Takeout as-is. The importer carries over titles, content, attachments, labels, checklist completion, dates, pinning, and archive state. Items in the trash are excluded. The local limits are 256 MiB and 12,000 entries per ZIP, 1 MiB per note JSON, and 8 MiB per attachment. Each ZIP must include the attachments referenced by its notes. [Export Keep data](https://support.google.com/keep/answer/10017039)
- **Evernote.** Upload a UTF-8 ENEX file. The importer keeps titles, content, tags, dates, attachments, and the original ENEX. Encrypted content remains in the original export. Local limits are 256 MiB per export, 24 MiB per note, and 8 MiB per attachment. [Export from Evernote](https://help.evernote.com/hc/en-us/articles/209005557-Export-Notes-and-Notebooks-as-ENEX-or-HTML)
- **Notion.** Export as Markdown and CSV with subpages, then upload the ZIP. Page hierarchy, CSV values, and included attachments referenced by Markdown are carried over. Original Markdown and CSV bytes are retained. Remote URLs remain references. Local limits are 256 MiB per export, 4 MiB per Markdown or CSV file, and 8 MiB per attachment. [Export from Notion](https://www.notion.com/help/export-your-content)
- **Apple Notes.** Upload Markdown or PDF, or a ZIP containing a folder of exported files and related attachments. The importer attaches files referenced by relative Markdown links and indexes PDF text layers by page. It keeps the original bytes. Local limits are 256 MiB per export or ZIP and 8 MiB per note or attachment. [Export Apple Notes](https://support.apple.com/guide/notes/import-export-and-print-notes-not201900c07/4.13/mac/26)
- **OneNote.** Upload a personal OneDrive notebook ZIP or an individual `.one` file. The importer keeps page content, table text, available images and embedded files, and provenance from folder, section, and page hierarchy. The original section remains available for download. Local limits are 256 MiB per export or ZIP, 8 MiB per section, 500 pages per section, and 8 MiB of attachments in total. [Export a OneNote notebook](https://support.microsoft.com/en-gb/office/export-and-import-onenote-notebooks-9996615a-3c9d-4810-8102-fb41d3b5ef55)

Apple Notes PDFs and OneNote use the local document extraction service and `DOCUMENT_API_TOKEN`. For OneNote, install Rust and build the section reader before starting the service.

```sh
cargo build --locked --release --manifest-path scripts/onenote-parser/Cargo.toml
npm run dev:documents
```

Once the upload finishes, import runs server-side. Check or resume a job from the import history. If server processing is forcibly interrupted, you can resume within five minutes of its last recorded progress. Uploading the same archive again reuses already imported notes and attachments. To resume after updating a Worker, keep the same R2 bucket for originals and D1 database for job history. Validate upload and resume on sample data before importing real exports. Imported notes appear in text search, MCP `search_originals`, and semantic search where configured.

Service icons come from their official store listings. Evernote and the elephant logo are trademarks of Bending Spoons US Inc.

### Authenticate the local web interface

In HTTPS deployments, setting a `WEB_UI_TOKEN` Worker secret enables the token sign-in on the top-level page. Generate a value separately from `POC_API_TOKEN` with `openssl rand -hex 32`. The token is held in memory. A reload or **Lock screen** returns to the sign-in screen.

`npm run dev:preview` skips sign-in on `127.0.0.1`. With a trusted local HTTPS origin for a mobile device, pass an explicit origin such as `--var LOCAL_WEB_PREVIEW_ORIGIN:https://192.168.0.26:8787` to allow access to the preview from that origin.

For plain HTTP on the same Wi-Fi network, set `WEB_UI_TOKEN` in `.dev.vars` and use your Mac’s local IP in this command. Both the Mac and phone need the token. You can provide two comma-separated origins to include the wired LAN IP.

```sh
npm run dev -- --ip 0.0.0.0 --port 8787 --var LOCAL_WEB_HTTP_ORIGIN:http://192.168.0.160:8787
```

For a sign-in-free mobile preview, the following example applies to port `8787` on `127.0.0.1` and `192.168.0.*`. Devices with access to those URLs can view and edit the local data.

```sh
npm run dev -- --ip 0.0.0.0 --port 8787 --var 'LOCAL_WEB_HTTP_PREVIEW_ORIGIN:http://127.0.0.1:8787,http://192.168.0.*:8787'
```

## Use MITAMA POKKE from ChatGPT

1. Append `/mcp` to the public HTTPS URL of your Worker deployed with the setup CLI.
2. In ChatGPT Web, add a custom MCP server under **Plugins** and enter that URL as the connection endpoint.
3. Select OAuth and sign in with the MCP account configured during MITAMA POKKE setup. See the MCP sign-in details in the setup CLI section above. [Connect a custom MCP server in ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

### Validation notes

- Six sample formats were registered from a ChatGPT conversation with `register_attachment`. The downloaded originals were compared with the uploaded samples. Download hosts are restricted to exact names in `FILE_DOWNLOAD_HOSTS`. The defaults include `files.oaiusercontent.com` and `sdmntprjapaneast.oaiusercontent.com`, which was observed during validation.
- The [Japanese README](README-ja.md) records individual audio and video tests in GPT-6.3 Astra and a separate Excel attachment test. The MCP input limit is 8 MiB per file, and download links expire after ten minutes. Use sample files for these checks because anyone with a current download link can use it.

[MCP file input reference](https://developers.openai.com/plugins/reference)

## Project documents

- [Share from iPhone, Mac, Windows, and Android](docs/sharing.md) (Japanese)
- [Design rules](docs/design-rules.md) (Japanese)
- [Initial research and design notes](docs/memo-app-handoff.md) (Japanese)
