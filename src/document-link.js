// 直接リンクは原本IDだけを受け付け、ログイン後も同じタブで開く。
export const DOCUMENT_LINK_KEY = "mitamapokke-linked-document";
export const DOCUMENT_ID = /^(?:[a-f0-9]{32}|[a-f0-9]{64})$/;

// ダウンロードURLとは別に、既存のWeb画面へ向かうURLを作る。
export function documentLink(baseUrl, id) {
  const target = new URL("/", baseUrl);
  target.searchParams.set("open", id);
  return target.href;
}
