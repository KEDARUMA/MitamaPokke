// 共有メモの入口と、ログイン前に同じタブへ入力を退避するキー。
export const shareComposerPath = "/share/compose";
export const shareComposerResumeKey = "mitamapokke-share-compose";

// Webアプリで受信した共有は、端末内にある下書きの識別子だけを引き継ぐ。
export const webShareReceiptId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
export const webShareResumeKey = "mitamapokke-web-share";
