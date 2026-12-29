// 共有内容はサーバーに送る前に端末内で一時保持する。
const SHARE_TTL_MS = 24 * 60 * 60 * 1000;
const SHARE_ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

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
  if (!SHARE_ID.test(id)) return null;
  const receipt = await accessInbox("readonly", (store) => store.get(id));
  if (!receipt || receipt.expiresAt > Date.now()) return receipt;
  await discardShare(id);
  return null;
}

// 保存または取り消しを終えた共有を端末から削除する。
export function discardShare(id) {
  return accessInbox("readwrite", (store) => store.delete(id));
}
