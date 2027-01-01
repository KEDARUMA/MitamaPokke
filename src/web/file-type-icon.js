import fileIcons from "../../assets/file-icons/extensions.json";

const MEDIA_ICONS = { audio: "audio", video: "video", image: "file-earmark-image", pdf: "file-earmark-pdf" };

// 添付と一覧で同じ拡張子別SVGアイコンを選ぶ。
export function fileTypeIcon(name, kind) {
  const suffixes = String(name ?? "").toLowerCase().replace(/^\./, "").split(".").slice(1);
  const extension = suffixes.map((_, index) => suffixes.slice(index).join(".") )
    .find((suffix) => Object.hasOwn(fileIcons, suffix));
  const iconType = fileIcons[extension] ?? MEDIA_ICONS[kind] ?? "file-earmark";
  const lastSuffix = suffixes.at(-1);
  return {
    iconType,
    extension: lastSuffix ? "." + lastSuffix : "",
    showExtension: Boolean(lastSuffix && !iconType.startsWith("filetype-")),
  };
}
