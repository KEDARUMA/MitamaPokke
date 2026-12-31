import { workspaceMessages } from "./workspace-messages.js";
import { errorMessages } from "./error-messages.js";

// 各行は日本語の原文と、英語・簡体字中国語・ヒンディー語・スペイン語の訳文。
const rows = [
  ["表示言語", "Language", "显示语言", "भाषा", "Idioma"],
  ["検索結果", "Search results", "搜索结果", "खोज के नतीजे", "Resultados de búsqueda"],
  ["MITAMA POKKEの検索結果", "MITAMA POKKE search results", "MITAMA POKKE 搜索结果", "MITAMA POKKE के खोज नतीजे", "Resultados de búsqueda de MITAMA POKKE"],
  ["添付ファイル", "Attachments", "附件", "अटैचमेंट", "Archivos adjuntos"],
  ["PDFを取得できませんでした。", "Could not load the PDF.", "无法加载 PDF。", "PDF लोड नहीं हो सका।", "No se pudo cargar el PDF."],
  ["部分一致", "Text match", "文本匹配", "टेक्स्ट मिलान", "Coincidencia de texto"],
  ["意味検索", "Semantic search", "语义搜索", "अर्थ के आधार पर खोज", "Búsqueda semántica"],
  ["部分一致と意味検索", "Text and semantic search", "文本和语义搜索", "टेक्स्ट और अर्थ से खोज", "Búsqueda textual y semántica"],
  ["「{query}」 {mode}", "“{query}” {mode}", "“{query}” {mode}", "“{query}” {mode}", "«{query}» {mode}"],
  ["{count}件", "Results: {count}", "{count} 项结果", "नतीजे: {count}", "Resultados: {count}"],
  ["意味検索を利用できなかった検索は部分一致のみです。", "Text matching was used where semantic search was unavailable.", "语义搜索不可用时仅使用文本匹配。", "जहाँ अर्थ के आधार पर खोज उपलब्ध नहीं थी, वहाँ टेक्स्ट मिलान का इस्तेमाल हुआ।", "Se utilizó la coincidencia de texto cuando la búsqueda semántica no estaba disponible."],
  ["バージョン {version}", "Version {version}", "版本 {version}", "संस्करण {version}", "Versión {version}"],
  ["一致する資料はありません。", "No matching items.", "没有匹配的资料。", "कोई मिलती-जुलती सामग्री नहीं मिली।", "No hay elementos que coincidan."],
  ["参照元メモ", "Related notes", "来源笔记", "संबंधित नोट", "Notas relacionadas"],
  ["{name} を開く", "Open {name}", "打开 {name}", "{name} खोलें", "Abrir {name}"],
  ["メモを開く", "Open note", "打开笔记", "नोट खोलें", "Abrir nota"],
  ["資料を開く", "Open item", "打开资料", "सामग्री खोलें", "Abrir elemento"],
  ["{start}〜{end}秒　", "{start}–{end}s · ", "{start}–{end} 秒 · ", "{start}–{end} सेकंड · ", "{start}–{end} s · "],
  ["PDF {page}ページ　", "PDF page {page} · ", "PDF 第 {page} 页 · ", "PDF पृष्ठ {page} · ", "PDF página {page} · "],
  ["{name} シート {range}　", "Sheet {name}, {range} · ", "工作表 {name}，{range} · ", "शीट {name}, {range} · ", "Hoja {name}, {range} · "],
];

// 文全体で翻訳し、ユーザーのデータは対応する位置に差し込む。
const languageColumn = { en: 1, "zh-Hans": 2, hi: 3, es: 4 };
const entries = new Map([...rows, ...workspaceMessages, ...errorMessages].map((row) => [row[0], row]));

// 古い取り込み履歴やAPIが返す、値を含む既存のエラー文言に対応する。
const dynamicErrors = [
  [/^1ファイルの上限は(\d+(?:\.\d+)?) MBです。$/, "1ファイルの上限は{limit} MBです。", "limit"],
  [/^メモ本文は(\d+(?:\.\d+)?) MiBまでです。$/, "メモ本文は{limit} MiBまでです。", "limit"],
  [/^(\.[a-z0-9]+(?:・\.[a-z0-9]+)*)形式のエクスポートファイルを選択してください。$/i,
    "{formats}形式のエクスポートファイルを選択してください。", "formats"],
];

// サーバーのHTMLとクライアントで同じ訳文を使う。
export function translate(locale, source, values) {
  const column = languageColumn[locale];
  const message = entries.get(source)?.[column] ?? source;
  return values ? message.replace(/\{(\w+)\}/g, (whole, key) => Object.hasOwn(values, key) ? values[key] : whole) : message;
}

// 診断情報はそのまま表示し、アプリが生成したメッセージに翻訳を適用する。
export function translateError(locale, source) {
  if (typeof source !== "string" || locale === "ja") return source;
  for (const [pattern, message, key] of dynamicErrors) {
    const match = pattern.exec(source);
    if (match) return translate(locale, message, { [key]: match[1] });
  }
  return translate(locale, source);
}

// HTMLに設定された言語でアプリの文言を返す。
export function t(source, values) {
  return translate(document.documentElement.lang, source, values);
}
