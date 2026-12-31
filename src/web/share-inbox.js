import { webShareReceiptId } from "../share-composer-link.js";

// 共有内容はサーバーに送る前に端末内で一時保持する。
const SHARE_TTL_MS = 24 * 60 * 60 * 1000;

// 読み取りと書き込みの両方でトランザクションの完了を待つ。
async function accessInbox(mode, operation) {
  const database = await new Promise((resolve, reject) => {
    const open = indexedDB.open("mitamapokke-share-inbox", 1);
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore("pending", { keyPath: "id" });
      store.createIndex("expiresAt", "expiresAt");
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction("pending", mode);
      const request = operation(transaction.objectStore("pending"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? new Error("共有内容を端末に保存できませんでした。"));
    });
  } finally {
    database.close();
  }
}

// 新しい共有を保持するときに、期限切れの共有も削除する。
export async function holdShare(text, files) {
  const now = Date.now();
  const id = crypto.randomUUID();
  await accessInbox("readwrite", (store) => {
    const expired = store.index("expiresAt").openCursor(IDBKeyRange.upperBound(now));
    expired.onsuccess = () => {
      const cursor = expired.result;
      if (!cursor) return;
      cursor.delete();
      cursor.continue();
    };
    return store.add({ id, text, files, expiresAt: now + SHARE_TTL_MS });
  });
  return id;
}

// 受信画面は端末上に保存された有効な共有だけを読み取る。
export async function readShare(id) {
  if (!webShareReceiptId.test(id)) return null;
  const receipt = await accessInbox("readonly", (store) => store.get(id));
  if (!receipt || receipt.expiresAt > Date.now()) return receipt;
  await discardShare(id);
  return null;
}

// 保存または取り消しを終えた共有を端末から削除する。
function discardShare(id) {
  return accessInbox("readwrite", (store) => store.delete(id));
}

// 保存または破棄の完了を待ってから、他の画面でも同じ受信を終えられるようにする。
export function finishReceivedShare(id, action) {
  return navigator.locks.request("mitamapokke-share:" + id, async () => {
    const receipt = await readShare(id);
    if (!receipt) throw new Error("この共有はすでに処理済みか、有効期限が切れています。");
    const result = await action?.(receipt);
    await discardShare(id);
    return result;
  });
}

// 大きな添付は保存をやり直しても、送信済みの原本を再利用する。
export function rememberShareUploads(receipt, uploadedIds) {
  return accessInbox("readwrite", (store) => store.put({ ...receipt, uploadedIds }));
}
