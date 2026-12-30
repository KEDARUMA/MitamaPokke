// Markdownの相対参照と同梱画像を、保存時と表示時で同じように照合する。
export function noteImagePath(src) {
  const origin = "https://note-files.invalid";
  if (!src || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(src.trim())) return;
  const url = URL.parse(src, origin + "/");
  if (!url || url.origin !== origin) return;
  try {
    return decodeURIComponent(url.pathname.slice(1)).normalize("NFC");
  } catch {
    return undefined;
  }
}
