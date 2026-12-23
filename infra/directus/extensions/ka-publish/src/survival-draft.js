// Immutable drafts only. The game continues to require a separately approved bank.
export function checkSurvivalDraft(row, previous) {
  const b = row.bank;
  const revision = (previous?.revision ?? 0) + 1;
  if (row.revision !== revision || row.stamp !== b.id + ':' + revision || row.slug !== b.id)
    throw Error('已有新版，請重新載入分類');
  const valid = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.length <= max;
  const current = previous?.bank;
  if (
    !valid(b.id, 48) ||
    !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(b.id) ||
    ['random', 'custom'].includes(b.id) ||
    b.schemaVersion !== 1 ||
    !Number.isSafeInteger(b.version) ||
    b.version < 1 ||
    b.version <= (current?.version ?? 0) ||
    b.version > 2147483647 ||
    b.publishStatus !== 'DRAFT' ||
    b.enabled !== false ||
    b.review?.status !== 'UNREVIEWED' ||
    b.review.reviewer !== null ||
    b.review.reviewedAt !== null
  )
    throw Error('只接受未審核的新版本草稿');
  if (
    !valid(b.nameZhTW, 20) ||
    row.name !== b.nameZhTW ||
    !valid(b.nameEn, 40) ||
    !valid(b.boundaryZhTW, 300) ||
    !valid(b.license, 100) ||
    !Array.isArray(b.sources) ||
    !b.sources.length ||
    b.sources.some((s) => !valid(s.text, 300)) ||
    !['ALL', '12+', '16+'].includes(b.ageRating) ||
    !['HUMAN', 'AI_DRAFT', 'PLACEHOLDER'].includes(b.origin) ||
    !['EASY', 'NORMAL', 'HARD'].includes(b.difficulty)
  )
    throw Error('分類、範圍、來源或授權不完整');
  if (
    !Array.isArray(b.answers) ||
    !b.answers.length ||
    b.answers.length > 2000 ||
    row.total !== b.answers.length ||
    Boolean(b.closedSet) !== (b.categoryType === 'CLOSED') ||
    (b.closedSet && b.closedSet.expectedTotal !== row.total)
  )
    throw Error('答案數量或分類類型不符');
  if (!Number.isSafeInteger(row.sequence) || row.sequence < (previous?.sequence ?? 0) || row.sequence > 2147483647)
    throw Error('答案序號錯誤');
  const existing = new Set(current?.answers.map((a) => a.id) ?? []);
  const ids = new Set(),
    keys = new Set();
  const norm = (s) => s.normalize('NFKC').trim().toLowerCase();
  for (const a of b.answers) {
    if (!a.id.startsWith(b.id + '.') || !/^\d{4,}$/.test(a.id.slice(b.id.length + 1)) || ids.has(a.id))
      throw Error('答案代碼錯誤');
    const n = Number(a.id.split('.')[1]);
    if (n < 1 || n > row.sequence || (!existing.has(a.id) && n <= (previous?.sequence ?? 0)))
      throw Error('不可重用舊序號');
    ids.add(a.id);
    const lists = [a.aliases ?? [], a.variants ?? [], a.synonyms ?? []];
    if (lists.some((l) => !Array.isArray(l) || l.length > 30)) throw Error('每組別名上限 30 個');
    for (const s of [a.canonical, ...lists.flat()]) {
      if (!valid(s, 64) || keys.has(norm(s))) throw Error('答案重複、過長或空白：' + String(s).slice(0, 64));
      keys.add(norm(s));
    }
  }
  for (const r of [...(b.confusables ?? []), ...(b.banned ?? [])])
    if (keys.has(norm(r.value))) throw Error('答案與排除清單衝突');
  return row;
}

/**
 * A zip of category files (`<id>.json`, content/category-bank/FORMAT.md) as the next draft revision of each category.
 * `latest` maps a category id to its newest saved row. A category whose answers and rules did not change is left alone.
 * Whatever a file claims about review or publication is dropped: an import is always an unreviewed draft.
 */
export function survivalPackRows(files, latest) {
  const rows = [];
  const problems = [];
  let same = 0;
  for (const [name, bytes] of files) {
    let bank;
    try {
      bank = JSON.parse(bytes.toString('utf8'));
    } catch {
      problems.push(`${name}：不是可以讀的 JSON`);
      continue;
    }
    const previous = latest.get(bank.id);
    bank = {
      ...bank,
      review: { status: 'UNREVIEWED', reviewer: null, reviewedAt: null },
      publishStatus: 'DRAFT',
      enabled: false,
      version: (previous?.bank.version ?? 0) + 1,
    };
    if (previous && content(previous.bank) === content(bank)) {
      same++;
      continue;
    }
    const revision = (previous?.revision ?? 0) + 1;
    const highest = Math.max(0, ...(bank.answers ?? []).map((a) => Number(String(a.id).split('.')[1]) || 0));
    const row = {
      stamp: `${bank.id}:${revision}`,
      slug: bank.id,
      name: bank.nameZhTW,
      revision,
      total: bank.answers?.length ?? 0,
      bank,
      sequence: Math.max(previous?.sequence ?? 0, highest),
    };
    try {
      rows.push(checkSurvivalDraft(row, previous));
    } catch (e) {
      problems.push(`${name}：${e.message}`);
    }
  }
  return { rows, problems, same };
}

const content = (b) =>
  JSON.stringify([b.nameZhTW, b.boundaryZhTW, b.difficulty, b.answers, b.confusables ?? [], b.banned ?? []]);
