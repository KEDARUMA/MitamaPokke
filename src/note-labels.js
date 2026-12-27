// 空白を含む既存ラベルも、引用符で囲んで入力欄に戻せるようにする。
export function formatNoteLabels(labels) {
  return labels.map((label) => "#" + (/\s|"/u.test(label) ? JSON.stringify(label) : label)).join(" ");
}

// #付きの入力をラベル名に変換し、重複するラベルは一つにまとめる。
export function parseNoteLabels(value) {
  if (typeof value !== "string" || value.length > 16 * 1024) {
    throw new Error("ラベル欄は16,384文字までです。");
  }
  const input = value.trim();
  const labels = new Set();
  let end = 0;
  for (const match of input.matchAll(/\s*#("(?:[^"\\]|\\.)*"|[^\s"]+)(?=\s|$)/gy)) {
    let label;
    try {
      label = (match[1].startsWith('"') ? JSON.parse(match[1]) : match[1]).normalize("NFC");
    } catch {
      break;
    }
    if (!label.trim() || label.length > 100) throw new Error("ラベルは1〜100文字で指定してください。");
    labels.add(label);
    end = match.index + match[0].length;
  }
  if (end !== input.length) throw new Error("ラベルは # を付け、空白で区切ってください。");
  return [...labels];
}
