export function parseCsv(input) {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (quoted) throw new Error('CSV: unterminated quoted field');
  row.push(field);
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}
export function csv(rows) {
  return rows
    .map((row) =>
      row
        .map(
          (v) =>
            '"' +
            String(v ?? '')
              .replace(/^[=+@\t\r-]/, "'$&")
              .replaceAll('"', '""') +
            '"',
        )
        .join(','),
    )
    .join('\r\n');
}
export function bind(input, topic) {
  const [head, ...rows] = parseCsv(input);
  if (
    !rows.length ||
    rows.length > 500 ||
    new Set(head).size !== head.length ||
    rows.some((r) => r.length !== head.length)
  )
    throw Error('請檢查欄位與題數（1–500）');
  if (!topic) return input;
  for (const [key, val] of [
    ['topics', topic.slug],
    ['category', topic.category],
  ]) {
    let i = head.indexOf(key);
    if (i < 0) i = head.push(key) - 1;
    for (const row of rows) {
      if (key === 'category' && row[i] && row[i] !== val) throw Error('大類與主題不符');
      row[i] = key === 'topics' ? [...new Set([...(row[i] || '').split('|').filter(Boolean), val])].join('|') : val;
    }
  }
  return csv([head, ...rows]);
}
export function move(ids, from, to) {
  return [...new Set([...(ids || []).filter((id) => id !== from), to])];
}
export function validateAnswers(bank) {
  const seen = new Set();
  const ids = new Set();
  for (const a of bank.answers) {
    if (!a.id.startsWith(bank.id + '.') || ids.has(a.id)) throw Error('答案 ID 錯誤');
    ids.add(a.id);
    for (const s of [a.canonical, ...(a.synonyms || []), ...(a.aliases || []), ...(a.variants || [])]) {
      const k = s.normalize('NFKC').trim().toLowerCase();
      if (!k || seen.has(k)) throw Error('空白或重複答案 ' + s);
      seen.add(k);
    }
  }
  if (bank.closedSet && bank.closedSet.expectedTotal !== ids.size) throw Error('封閉集合數量不符');
}
