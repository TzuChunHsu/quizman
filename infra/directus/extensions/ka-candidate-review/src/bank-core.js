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

export function nextAnswerId(b) {
  const n = Math.max(b.sequence ?? 0, ...b.answers.map((a) => Number(a.id.slice(b.id.length + 1)))) + 1;
  return b.id + '.' + String(n).padStart(4, '0');
}
export const answerHeader = ['canonical', 'synonyms', 'aliases', 'variants'];
export function appendAnswers(b, input) {
  const [head, ...rows] = parseCsv(input);
  if (
    !rows.length ||
    !head.includes('canonical') ||
    head.some((k) => !answerHeader.includes(k)) ||
    new Set(head).size !== head.length ||
    rows.length + b.answers.length > 2000
  )
    throw Error('請使用答案 CSV 範本，每類最多 2000 筆');
  const copy = { ...b, answers: [...b.answers] };
  for (const [index, row] of rows.entries()) {
    if (row.length !== head.length) throw Error('第 ' + (index + 2) + ' 列欄數不符');
    const item = { id: nextAnswerId(copy) };
    head.forEach((k, i) => {
      item[k] =
        k === 'canonical'
          ? row[i].trim()
          : row[i]
              .split('|')
              .map((s) => s.trim())
              .filter(Boolean);
    });
    copy.answers.push(item);
  }
  validateAnswers({ ...copy, closedSet: null });
  return copy;
}
export function draftRow(b, revision) {
  validateAnswers(b);
  const bank = {
    ...b,
    categoryType: b.closedSet ? 'CLOSED' : 'OPEN',
    version: b.version + 1,
    enabled: false,
    publishStatus: 'DRAFT',
    review: { status: 'UNREVIEWED', reviewer: null, reviewedAt: null },
  };
  const sequence = Number(nextAnswerId(b).split('.')[1]) - 1;
  delete bank.sequence;
  return {
    sequence,
    stamp: b.id + ':' + revision,
    slug: b.id,
    name: b.nameZhTW,
    total: b.answers.length,
    revision,
    bank,
  };
}

/**
 * The file the private bank exporter takes (docs/PRIVATE_CATEGORY_BANKS.md, step 1), built from a saved draft when the
 * Owner has read every answer. Approving is the human review step; publishing still goes through the exporter, which
 * re-checks the publication gate and capacity, and the private R2 upload.
 */
export function approvedBank(b, reviewer, today) {
  if (!b.version || b.version < 1) throw Error('請先儲存分類，再核准');
  if (b.origin !== 'HUMAN') throw Error('作者須為 HUMAN：AI 草稿請逐筆看過後把作者改成 HUMAN 並儲存');
  if (!b.license?.trim() || /^TBD/i.test(b.license) || b.isTestData) throw Error('授權未定或為測試資料，不能核准');
  if (typeof reviewer !== 'string' || !reviewer.trim()) throw Error('找不到核准者名稱');
  validateAnswers(b);
  const bank = {
    ...b,
    categoryType: b.closedSet ? 'CLOSED' : 'OPEN',
    review: { status: 'APPROVED', reviewer: reviewer.trim().slice(0, 80), reviewedAt: today },
    publishStatus: 'PUBLISHED',
    enabled: true,
  };
  delete bank.sequence;
  return bank;
}
