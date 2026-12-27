import { attachmentMedia } from "../attachment-types.js";
import { setupAttachmentPlayback } from "./attachment-playback.js";

// 添付の表示順を保ったまま、現在のファイルだけをプレビューする。
export function setupAttachmentPreview({ request, localOriginalUrl, placeholder }) {
  const dialog = document.getElementById("attachment-preview");
  const stage = document.getElementById("attachment-preview-stage");
  const caption = document.getElementById("attachment-preview-name");
  const previous = document.getElementById("attachment-preview-prev");
  const next = document.getElementById("attachment-preview-next");
  const close = document.getElementById("attachment-preview-close");
  const external = document.getElementById("attachment-preview-external");
  const download = document.getElementById("attachment-preview-download");
  const attachPlayback = setupAttachmentPlayback(dialog);
  let entries = [];
  let index = 0;
  let trigger;
  let release;

  // 期限切れが近ければ署名付きリンクを更新し、表示用URLも同じオリジンに保つ。
  async function originalLink(file, signal) {
    if (Date.parse(file.expiresAt) > Date.now() + 60_000) return file;
    return request("/api/files/" + file.id, { signal });
  }

  // 動画・音声の通信を止め、未使用の一時URLを切り替え時に解放する。
  function show() {
    release?.();
    const { file, saved, thumbnail } = entries[index];
    const name = saved ? file.fileName : file.name;
    const { kind, mimeType } = attachmentMedia(name, saved ? file.mimeType : file.type);
    const controller = new AbortController();
    const { signal } = controller;
    let blobUrl;
    let keepBlob = false;
    let media;
    let refreshTimer;
    let failed = false;
    release = () => {
      controller.abort();
      clearTimeout(refreshTimer);
      if (media?.matches("audio, video")) {
        media.removeAttribute("src");
        media.load();
      }
      if (blobUrl && !keepBlob) URL.revokeObjectURL(blobUrl);
    };
    caption.textContent = name;
    caption.title = name;
    previous.hidden = next.hidden = entries.length < 2;
    previous.disabled = index === 0;
    next.disabled = index === entries.length - 1;
    external.hidden = true;
    external.removeAttribute("href");
    external.onclick = null;
    download.hidden = !saved;
    const fallback = placeholder(name);
    stage.replaceChildren(fallback);

    // PDFの1ページ目ができている場合はサムネイルの描画結果を再利用する。
    if (kind === "pdf" && thumbnail) {
      const displayThumbnail = () => {
        if (thumbnail.hidden || failed) return;
        const canvas = document.createElement("canvas");
        canvas.width = thumbnail.width;
        canvas.height = thumbnail.height;
        canvas.getContext("2d").drawImage(thumbnail, 0, 0);
        stage.replaceChildren(canvas);
      };
      displayThumbnail();
      thumbnail.addEventListener("previewready", displayThumbnail, { signal, once: true });
    }

    // 原本を取得できない場合は、現在のファイルのSVG表示に戻る。
    const fallbackOnError = () => {
      if (signal.aborted) return;
      failed = true;
      controller.abort();
      external.hidden = true;
      stage.replaceChildren(fallback);
    };

    // 表示面を明示的に操作したときだけPDFを新しいタブで開く。
    const prepare = async () => {
      const original = !saved ? null
        : Date.parse(file.expiresAt) > Date.now() + 60_000 ? file : await originalLink(file, signal);
      if (signal.aborted || !kind) return;
      let source;
      if (saved) {
        const url = new URL(localOriginalUrl(original.downloadUrl), location.origin);
        if (kind !== "image") url.searchParams.set("preview", "1");
        source = url.pathname + url.search;
      } else {
        if (kind === "pdf" && !(await file.slice(0, 1024).text()).includes("%PDF-")) return;
        if (signal.aborted) return;
        blobUrl = URL.createObjectURL(file.slice(0, file.size, mimeType));
        source = blobUrl;
      }
      if (kind === "pdf") {
        if (saved) {
          const response = await fetch(source, { method: "HEAD", mode: "same-origin", signal });
          if (signal.aborted || !response.ok) return fallbackOnError();
          clearTimeout(refreshTimer);
          refreshTimer = setTimeout(() => { void prepare().catch(fallbackOnError); },
            Math.max(1000, Date.parse(original.expiresAt) - Date.now() - 30_000));
        }
        external.href = source;
        external.hidden = false;
        external.onclick = (event) => {
          if (saved && Date.parse(original.expiresAt) <= Date.now()) {
            event.preventDefault();
            void prepare().catch(fallbackOnError);
          } else {
            keepBlob = !saved;
          }
        };
        return;
      }
      media = document.createElement(kind === "image" ? "img" : kind);
      media.addEventListener("error", fallbackOnError, { signal });
      if (kind === "image") {
        media.alt = name;
      } else {
        media.preload = "metadata";
        if (kind === "video") {
          media.playsInline = true;
          media.disablePictureInPicture = true;
        }
        media.setAttribute("aria-label", name);
      }
      media.src = source;
      if (kind === "audio") stage.append(media);
      else stage.replaceChildren(media);
      if (kind === "audio" || kind === "video") attachPlayback(media, kind, signal);
    };
    download.onclick = async (event) => {
      if (Date.parse(file.expiresAt) > Date.now()) return;
      event.preventDefault();
      try {
        const original = await originalLink(file, signal);
        if (!signal.aborted) location.assign(localOriginalUrl(original.downloadUrl));
      } catch {
        if (!signal.aborted) download.title = "原本を取得できませんでした";
      }
    };
    if (saved) {
      download.href = localOriginalUrl(file.downloadUrl);
      download.download = name;
      download.title = "原本をダウンロード";
    }
    void prepare().catch(fallbackOnError);
  }

  // 先頭と末尾で止まり、文字入力やメディア標準操作と矢印キーを競合させない。
  function move(step) {
    const target = index + step;
    if (target < 0 || target >= entries.length) return;
    index = target;
    show();
    if (document.activeElement?.disabled) (step > 0 ? previous : next).focus();
  }
  previous.addEventListener("click", () => move(-1));
  next.addEventListener("click", () => move(1));
  close.addEventListener("click", () => {
    if (dialog.contains(document.fullscreenElement)) void document.exitFullscreen().catch(() => {});
    dialog.close();
  });
  dialog.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)
        || event.target.closest(".attachment-playback, .attachment-playback-bar, .attachment-playback-speed-control")
        || event.target.matches("audio, video")) return;
    event.preventDefault();
    move(event.key === "ArrowLeft" ? -1 : 1);
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    release?.();
    release = null;
    stage.replaceChildren();
    external.removeAttribute("href");
    external.onclick = null;
    download.removeAttribute("href");
    download.onclick = null;
    entries = [];
    if (trigger?.isConnected) trigger.focus();
    trigger = null;
  });
  return {
    open(items, selected, origin) {
      const found = items.findIndex(({ file }) => file === selected);
      if (found < 0) return;
      entries = items;
      index = found;
      trigger = origin;
      show();
      if (!dialog.open) dialog.showModal();
      close.focus();
    },
  };
}
