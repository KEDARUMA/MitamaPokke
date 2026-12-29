// D1の一行に収まるように、再索引で使う抽出結果を分割する。
const SOURCE_CHUNK_SIZE = 96 * 1024;

// 同じ原本の抽出結果を再利用し、再試行で重複保存しない。
export function searchSourceStatements(db, id, sections) {
  if (!sections) return [];
  const content = JSON.stringify(sections);
  const insert = db.prepare("INSERT OR IGNORE INTO search_source_chunks VALUES (?, ?, ?)");
  const statements = [];
  let position = 0;
  for (let offset = 0; offset < content.length;) {
    let end = Math.min(offset + SOURCE_CHUNK_SIZE, content.length);
    const next = content.charCodeAt(end);
    if (next >= 0xdc00 && next <= 0xdfff) end -= 1;
    statements.push(insert.bind(id, position++, content.slice(offset, end)));
    offset = end;
  }
  return statements;
}

// 編集時に処理中の担当を外し、以前のベクトルを公開しない。
export function invalidateSemantic(db, id, guard, bindings) {
  return db.prepare(`
    INSERT INTO semantic_index (original_id, state, updated_at)
    SELECT ?, 'pending', ? WHERE ${guard}
    ON CONFLICT (original_id) DO UPDATE SET state = 'pending', updated_at = excluded.updated_at,
      next_position = 0, run_token = NULL, error = NULL
  `).bind(id, Date.now(), ...bindings);
}
