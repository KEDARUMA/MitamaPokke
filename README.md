<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/mitamapokke-readme-title-dark.svg">
    <img src="assets/mitamapokke-readme-title.svg" alt="MITAMA POKKE" width="336" height="44">
  </picture>
</h1>

<h2 align="center">Save notes from ChatGPT and find photos and videos in your own words</h2>

<p align="center">An AI-first personal notes app that runs on your own Cloudflare account.</p>

<p align="center">
  <img src="assets/readme-library.png" width="880" alt="MITAMA POKKE library showing nested labels and notes with photo previews">
</p>

<p align="center">
  <a href="https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FKEDARUMA%2FMitamaPokke"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare"></a>
</p>

<p align="center">
  <a href="#deploy-to-your-cloudflare-account">Deployment guide</a> ·
  <a href="#use-mitama-pokke-from-chatgpt">ChatGPT setup</a> ·
  <a href="#move-your-notes-from-google-keep">Move from Google Keep</a> ·
  <a href="docs/technical-guide.md">Technical guide</a> ·
  <a href="README-ja.md" lang="ja">日本語</a>
</p>

[![Latest GitHub release](https://img.shields.io/github/v/release/KEDARUMA/MitamaPokke?sort=date&logo=github&color=225840)](https://github.com/KEDARUMA/MitamaPokke/releases/latest)
[![GitHub stars](https://img.shields.io/github/stars/KEDARUMA/MitamaPokke?logo=github)](https://github.com/KEDARUMA/MitamaPokke/stargazers)
[![GitHub forks](https://img.shields.io/github/forks/KEDARUMA/MitamaPokke?logo=github)](https://github.com/KEDARUMA/MitamaPokke/forks)
[![Open GitHub issues](https://img.shields.io/github/issues/KEDARUMA/MitamaPokke?logo=github)](https://github.com/KEDARUMA/MitamaPokke/issues)

[![Runs on Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-f38020?logo=cloudflare&logoColor=white)](#deploy-to-your-cloudflare-account)
[![ChatGPT integration via MCP](https://img.shields.io/badge/ChatGPT-MCP-225840)](#use-mitama-pokke-from-chatgpt)
[![Installable web app](https://img.shields.io/badge/Web%20app-PWA-225840)](#use-it-on-your-phone-or-computer)
[![Five supported display languages](https://img.shields.io/badge/Languages-5-225840)](#display-language)

## An AI-first notes app

Connect ChatGPT or another MCP-compatible chat client and ask, “Save that as a note” or “Find my travel plans in my notes.” [Connect ChatGPT](#use-mitama-pokke-from-chatgpt)

## Attach files of any type

Write notes in plain text, Markdown, or HTML. Attach original files within the upload size limits and preview supported photos, videos, and music in the app.

## Search images, videos, and music in your own words

Semantic search (RAG) finds notes and supported files by what they contain. Try “receipts from September 2026,” “sunset at the beach,” or “jazz with a female vocalist” when you can’t remember the filename. [Supported audio and video formats](docs/technical-guide.md#search-audio-and-video-by-content)

## Use it on your phone or computer

MITAMA POKKE is a progressive web app (PWA) you can open in a browser. Install it from your browser to launch it from your home screen or app launcher and use it like a desktop or mobile app.

## Save notes from an app’s Share menu

On Android (Chrome) and Windows (Edge), you can share to MITAMA POKKE after installing the web app. On iPhone and Mac, use the shortcut to save notes from the Share menu. [Device sharing guide](docs/sharing.md)

## Your notes in your own Cloudflare account

Your notes and attachments are stored in your own Cloudflare account. As a guide, the free storage allowance covers about 19,500 short text notes or 9,700 short notes with one image each. Usage depends on the size and number of attachments and how often you search and index content. [Cloudflare free allowances](docs/cloudflare-free-tier.md)

You’ll need a Cloudflare account. Once you have one, follow the [deployment guide](#deploy-to-your-cloudflare-account).

## Deploy to your Cloudflare account

1. Select **Deploy to Cloudflare** at the top of this page, authorize GitHub and Cloudflare, and choose your own Cloudflare account. If you are new to R2, enable it in Cloudflare. [Get started with R2](https://developers.cloudflare.com/r2/get-started/)
2. Enter a private 20- to 64-character `INITIAL_SETUP_CODE` in the deployment form. A password manager can generate it.
3. Open your Worker URL and enter the same setup code. Register an ID and password to start saving and searching notes and files in your browser.

For ChatGPT or device sharing, follow the [setup CLI guide](docs/technical-guide.md#deploy-with-the-setup-cli).

## Why I built MITAMA POKKE

I used Google Keep to collect notes, but four things kept getting in the way. I couldn’t connect it to ChatGPT through MCP with a free personal Google account. Keep accepted only a few kinds of attachments, so I had to store some files elsewhere. A small difference in wording could make a note hard to find with substring search. The limited formatting also made longer notes hard to organize.

I built MITAMA POKKE to solve those problems in one app. I wanted to capture a conversation or a file where I found it, format it as a note, and find it again even when I couldn’t remember the exact words.

## Use MITAMA POKKE from ChatGPT

1. Append `/mcp` to the public HTTPS URL of your Worker deployed with the setup CLI.
2. In ChatGPT Web, add a custom MCP server under **Plugins** and enter that URL as the connection endpoint.
3. Select OAuth and sign in with the MCP account configured during MITAMA POKKE setup. See [MCP sign-in and OAuth setup](docs/technical-guide.md#mcp-and-external-api) for details. [Connect a custom MCP server in ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

## Move your notes from Google Keep

Export your Keep notes with Google Takeout. Open **Settings → Import** in MITAMA POKKE and select the ZIP without extracting it. Titles, note contents, attachments, labels, and checklist states are carried over. See the [import guide](docs/technical-guide.md#import-notes-from-other-apps) for details and other supported apps.

## Display language

The web app, ChatGPT search widget, and generated iPhone and Mac shortcut default to English. They support English, Japanese, Simplified Chinese, Hindi, and Spanish.

- In the web app, choose a language under **Settings → Language**. The selection is saved in your browser.
- In the search widget, choose a language above the results. ChatGPT’s storage settings determine whether the widget can remember your selection.
- To use a different language on iPhone or Mac, [generate and install the shortcut in your preferred language](docs/technical-guide.md#sharing-from-a-device).
- The MITAMA POKKE shared note screen uses the web app’s **Settings → Language** selection and defaults to English.
- The device’s share menu uses the device language settings.
