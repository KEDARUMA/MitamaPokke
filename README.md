<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/mitamapokke-readme-title-dark.svg">
    <img src="assets/mitamapokke-readme-title.svg" alt="MITAMA POKKE" width="336" height="44">
  </picture>
</h1>

![MITAMA POKKE library showing nested labels in the sidebar and a grid of notes with photo previews](assets/readme-library.png)

MITAMA POKKE is an AI-first personal notes app. Save notes from AI chat, find notes and attachments by describing what you remember, and bring over your existing notes from Google Keep.

[日本語](README-ja.md) · [ChatGPT setup](#use-mitama-pokke-from-chatgpt) · [Move from Google Keep](#move-your-notes-from-google-keep) · [Technical guide](docs/technical-guide.md)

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

Open MITAMA POKKE in a browser or install it as a Progressive Web App (PWA) to launch it from your home screen or app launcher.

Save from apps that support system sharing using the installed web app on Android or Windows, or the shortcut on iPhone or Mac. [Device sharing guide](docs/sharing.md)

## Your notes in your own Cloudflare account

Notes and attachments live in the Cloudflare account you deploy to. Around 1,000 mostly text notes is a reasonable starting point for staying within the free allowances. Usage depends on your attachments and how often you search and index content. [Cloudflare pricing and free allowances](https://developers.cloudflare.com/workers/platform/pricing/)

You’ll need a Cloudflare account. Use the **Deploy to Cloudflare** button below to get started.

## Deploy to your Cloudflare account

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FKEDARUMA%2FMitamaPokke)

1. Select the button, authorize GitHub and Cloudflare, and choose your own Cloudflare account. If you are new to R2, enable it in Cloudflare. [Get started with R2](https://developers.cloudflare.com/r2/get-started/)
2. Enter a private 20- to 64-character `INITIAL_SETUP_CODE` in the deployment form. A password manager can generate it.
3. Open your Worker URL and enter the same setup code. Register an ID and password to start saving and searching notes and files in your browser.

For ChatGPT or device sharing, follow the [setup CLI guide](docs/technical-guide.md#deploy-with-the-setup-cli).

## Note editor and attachment previews

<img src="assets/readme-note-editor.png" alt="Markdown note editor with charts and image attachments" width="520">

![Video preview with playback speed, skip controls, and a seek bar](assets/readme-video-preview.png)

![In-app preview of a photo of a red dahlia](assets/readme-image-preview.png)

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
