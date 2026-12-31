import { t } from "./messages.js";
import { webShareReceiptId, webShareResumeKey } from "../share-composer-link.js";
import { finishReceivedShare, readShare } from "./share-inbox.js";

// 共有データを表示し、確認後に既存のWeb認証で登録する。
export function setupShareInbox({ request, onSaved, showStatus, openDraft }) {
  const url = new URL(location.href);
  let pending;
  try { pending = JSON.parse(sessionStorage.getItem(webShareResumeKey)); } catch {}
  const incomingId = url.searchParams.get("share");
  const id = incomingId ?? pending?.id;
  const receivedError = url.searchParams.get("share-error");
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/share-worker.js").catch(() => {
      if (receivedError === "unavailable") {
        showStatus("share-inbox-status", t("受信機能を準備できませんでした。接続先のHTTPS設定を確認してください。"), true);
      }
    });
  }
  if (!id && !receivedError) return null;
  if (!incomingId && !receivedError && webShareReceiptId.test(id ?? "")) {
    url.searchParams.set("share", id);
    history.replaceState(history.state, "", url);
  }
  const panel = document.getElementById("share-inbox");
  const content = document.getElementById("share-inbox-content");
  const text = document.getElementById("share-inbox-text");
  const files = document.getElementById("share-inbox-files");
  const actions = document.getElementById("share-inbox-actions");
  const save = document.getElementById("share-inbox-save");
  const cancel = document.getElementById("share-inbox-cancel");

  // 一時保管が終わった共有の参照をアドレス欄から外す。
  function clearLocation() {
    url.searchParams.delete("share");
    url.searchParams.delete("share-error");
    history.replaceState(history.state, "", url);
    try { sessionStorage.removeItem(webShareResumeKey); } catch {}
  }

  // 複数画面からでも同じ共有に対する保存と取り消しを直列に処理する。
  async function finishShare(keep) {
    save.disabled = cancel.disabled = true;
    showStatus("share-inbox-status", keep ? t("保存しています…") : "");
    const savedItems = [];
    try {
      await finishReceivedShare(id, keep ? async (receipt) => {
        if (receipt.text) {
          savedItems.push(await request("/api/share", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ text: receipt.text }),
          }));
        }
        for (const [index, file] of receipt.files.entries()) {
          savedItems.push(await request("/api/share", {
            method: "POST",
            headers: {
              "content-type": file.type || "application/octet-stream",
              "x-file-name": encodeURIComponent(file.name.toWellFormed()),
              "x-share-id": id + ":" + index,
            },
            body: file,
          }));
        }
      } : undefined);
      clearLocation();
      content.hidden = actions.hidden = true;
      text.textContent = "";
      files.replaceChildren();
      const ready = savedItems.every(({ searchStatus }) => searchStatus === "ready");
      const message = !keep ? t("共有された内容を破棄しました。") : ready ? t("共有された内容を保存しました。検索できます。")
        : t("共有された内容を保存しました。検索状況は各資料を開いて確認できます。");
      showStatus("share-inbox-status", message);
    } catch (error) {
      showStatus("share-inbox-status", error.message, true);
    } finally {
      save.disabled = cancel.disabled = false;
      if (keep) onSaved();
    }
  }

  save.addEventListener("click", () => finishShare(true));
  cancel.addEventListener("click", () => finishShare(false));

  return async () => {
    if (receivedError) {
      panel.hidden = false;
      panel.focus();
      clearLocation();
      showStatus("share-inbox-status", receivedError === "empty"
        ? t("共有された内容がありません。") : t("共有を受け取れませんでした。MITAMA POKKEを開いてからもう一度共有してください。"), true);
      return;
    }
    try {
      const receipt = await readShare(id);
      if (!receipt) {
        clearLocation();
        throw new Error(t("この共有はすでに処理済みか、有効期限が切れています。"));
      }
      if (openDraft) {
        openDraft(receipt, pending?.id === id ? pending : undefined, clearLocation);
        try { sessionStorage.removeItem(webShareResumeKey); } catch {}
        return;
      }
      panel.hidden = false;
      panel.focus();
      text.textContent = receipt.text;
      text.hidden = !receipt.text;
      files.replaceChildren(...receipt.files.map((file) => {
        const item = document.createElement("li");
        item.textContent = file.name;
        return item;
      }));
      files.hidden = !receipt.files.length;
      content.hidden = actions.hidden = false;
    } catch (error) {
      panel.hidden = false;
      panel.focus();
      showStatus("share-inbox-status", error.message, true);
    }
  };
}
