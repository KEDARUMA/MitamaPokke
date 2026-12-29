import { holdShare } from "./share-inbox.js";

// 共有データを端末内に保管し、既存のWeb画面へ戻す。
async function receiveShare(request) {
  const destination = new URL("/", request.url);
  try {
    const form = await request.formData();
    const files = form.getAll("files").filter((file) => file instanceof File);
    const title = String(form.get("title") ?? "").trim();
    const text = String(form.get("text") ?? "").trim();
    const url = String(form.get("url") ?? "").trim();
    const body = text || url
      ? [...new Set([title, text, text.includes(url) ? "" : url].filter(Boolean))].join("\n\n")
      : files.length ? "" : title;
    if (body || files.length) destination.searchParams.set("share", await holdShare(body, files));
    else destination.searchParams.set("share-error", "empty");
  } catch {
    destination.searchParams.set("share-error", "unavailable");
  }
  return Response.redirect(destination, 303);
}

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === "POST" && event.request.mode === "navigate"
      && url.origin === self.location.origin && url.pathname === "/share-target") {
    event.respondWith(receiveShare(event.request));
  }
});
