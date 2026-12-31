// アプリと共有ショートカットで選べる表示言語。
export const languages = Object.freeze({
  en: "English",
  ja: "日本語",
  "zh-Hans": "简体中文",
  hi: "हिन्दी",
  es: "Español",
});

// APIや共有先から受け取った値を、対応する言語コードに揃える。
export function supportedLocale(value) {
  if (typeof value !== "string") return undefined;
  const parts = value.toLowerCase().split("-");
  const [language] = parts;
  if (language === "zh") return "zh-Hans";
  return Object.hasOwn(languages, language) ? language : undefined;
}

// ブラウザーの表示言語だけを記録するCookie。
export const localeCookie = "mitamapokke-locale";

// 初回表示と選択を読み取れない場合は英語を使う。
export function localeFromCookie(cookie = "") {
  const entry = cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(localeCookie + "="));
  return supportedLocale(entry?.slice(localeCookie.length + 1)) ?? "en";
}
