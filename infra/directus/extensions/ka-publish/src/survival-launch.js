// 逛三園主題上架／下架 from 題目匯入 (ADR 0042). The hook reads the drafts and calls the API; the rules live here.

/** Categories per call to the API: a bank is up to about 45 KB. */
export const BANKS_PER_CALL = 10;

/** The newest saved revision of every category, by id. */
export function newestDrafts(rows) {
  const newest = new Map();
  for (const row of rows) if (row.revision > (newest.get(row.slug)?.revision ?? 0)) newest.set(row.slug, row);
  return newest;
}

/** 下架主題 as typed: a category's name or id. Answers the ids, and the entries that match no category. */
export function findCategories(entries, newest) {
  const fold = (s) => String(s).normalize('NFKC').trim().toLowerCase();
  const byName = new Map(
    [...newest.values()].flatMap((r) => [
      [fold(r.name), r.slug],
      [fold(r.slug), r.slug],
    ]),
  );
  const typed = (entries ?? []).map((e) => String(e).trim()).filter(Boolean);
  return {
    ids: [...new Set(typed.map((e) => byName.get(fold(e))).filter(Boolean))],
    unknown: typed.filter((e) => !byName.has(fold(e))),
  };
}

export function batches(list, size = BANKS_PER_CALL) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export function survivalReport({
  published = 0,
  unchanged = 0,
  answers = 0,
  open = true,
  retired = [],
  problems = [],
}) {
  const lines = [];
  if (published || unchanged) {
    lines.push(
      `逛三園上架：${published} 個主題新上架${unchanged ? `，${unchanged} 個本來就在架上` : ''}，共 ${answers} 個答案。`,
    );
    lines.push(
      open
        ? '玩家現在重新開啟開房頁就看得到。'
        : '目前線上的內容版本還沒打開逛三園或 AI 題目，要等下一次「內容發布」完成後，玩家才看得到。',
    );
  }
  if (retired.length) lines.push(`已下架：${retired.join('、')}。進行中的房間會玩完。`);
  if (problems.length) lines.push(`沒有處理：\n${problems.map((p) => `・${p}`).join('\n')}`);
  return lines.join('\n') || '沒有逛三園主題可以處理。';
}
