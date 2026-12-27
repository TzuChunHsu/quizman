// What a publish did, in words the Owner can read. The API answers with one English line per finding (over 200 for a
// full bank); this groups them: what went live, what stays closed and why, and what can be ignored. The raw answer
// stays in publish_result for support.

const MODE = { MULTIPLE_CHOICE: '選擇題', TEXT_ENTRY: '打字' };
const LEVEL = { EASY: '簡單', NORMAL: '普通', HARD: '困難' };

/** `topicNames` maps a topic slug to its name. */
export function publishReport(result, { topicNames = new Map(), activated = true } = {}) {
  if (!result) return '';
  if (!result.releaseId) {
    const errors = result.details?.errors ?? [];
    return [
      '發布失敗，玩家看到的內容沒有改變。',
      result.error ?? '',
      result.code === 'CONFLICT'
        ? '原因：送審後遊戲已經換成別的版本。把這張發布單改回草稿，再送審一次就好。'
        : result.message && !result.error
          ? `原因：${result.message}`
          : '',
      ...errors.slice(0, 20).map((e) => `✗ ${e}`),
      errors.length > 20 ? `⋯⋯還有 ${errors.length - 20} 個問題` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }
  const closed = new Map();
  const other = [];
  let sizes = 0;
  let live = null;
  let repeats = 0;
  for (const w of result.warnings ?? []) {
    let m;
    if ((m = /^(\d+) AI questions go live .*?(?:; (\d+) of them in ranked play|; never ranked|$)/.exec(w)))
      live = { all: Number(m[1]), ranked: Number(m[2] ?? 0) };
    else if ((m = /^topic (\S+) (\w+)\/(\w+): (\d+) fact families < (\d+)/.exec(w))) {
      const name = topicNames.get(m[1]) ?? m[1];
      closed.set(name, [
        ...(closed.get(name) ?? []),
        `${MODE[m[2]] ?? m[2]}${LEVEL[m[3]] ?? m[3]}差 ${m[5] - m[4]} 題`,
      ]);
    } else if (/^cosmetic .* over the \d+ warning size$/.test(w)) sizes++;
    else if (/^ranked \w+: .*(weighted share|stays closed)/.test(w)) repeats++;
    else other.push(w);
  }
  const ready = result.rankedReady ?? {};
  const queue = (mode, label) =>
    ready[mode]
      ? ready[mode].ok
        ? `✓ ${label}開放，可用 ${ready[mode].unique} 題`
        : `－ ${label}不開放：目前 ${ready[mode].unique} 題，至少要 ${ready[mode].need} 題`
      : '';
  return [
    activated ? '發布成功，玩家重新打開 App 就會看到。' : '發布成功，但還沒有啟用。',
    live ? `✓ 題目上線 ${live.all} 題，其中 ${live.ranked} 題可以進排位` : '',
    queue('MULTIPLE_CHOICE', '選擇題排位'),
    queue('TEXT_ENTRY', '打字題排位'),
    closed.size ? `－ 題數不夠、先不開放的難度（每個難度要 60 題）：` : '',
    ...[...closed].map(([name, list]) => `  ${name}：${list.join('、')}`),
    ...other.slice(0, 20).map((w) => `！ ${w}`),
    other.length > 20 ? `！ 另有 ${other.length - 20} 則提醒` : '',
    repeats ? `可以不理會：排位有 ${repeats} 個分類題數偏少，題目會比較快重複。` : '',
    sizes ? `可以不理會：${sizes} 個圖檔比建議大小略大，不影響使用。` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const COUNTS = {
  topics: '主題',
  questions: '題目',
  shopItems: '造型',
  skus: '儲值商品',
  offers: '優惠',
  announcements: '公告',
  achievements: '成就',
  missions: '任務',
};

/**
 * What the Owner is about to confirm (owner.js releasePreview), in words. `groupNames` maps a config group to its name
 * in the CMS, `current` is the release players have now.
 */
export function reviewText(preview, { groupNames = {}, current = null } = {}) {
  const groups = (list) => list.map((g) => groupNames[g] ?? g).join('、');
  const counts = Object.entries(COUNTS)
    .filter(([k]) => preview.counts?.[k])
    .map(([k, label]) => `${label} ${preview.counts[k]}`);
  const art = preview.cosmetics;
  return [
    `這次會上線：${counts.join('、') || '沒有內容'}`,
    current ? `取代目前的版本：${current}` : '',
    preview.questionsTooLong
      ? `－ ${preview.questionsTooLong} 題太長，不會上線（題目 70 字、選項 20 字、合計 120 字以內）`
      : '',
    preview.changedGroups?.length ? `有改到的設定：${groups(preview.changedGroups)}` : '設定沒有變更',
    art?.goingOnSale?.length ? `新上架的造型：${art.goingOnSale.length} 件` : '',
    art?.goingOffSale?.length ? `下架的造型：${art.goingOffSale.length} 件` : '',
    art?.ownedArtChanges?.length ? `！ ${art.ownedArtChanges.length} 件玩家已擁有的造型會換圖` : '',
    preview.highRisk
      ? '下一步：到「發布核准」輸入確認碼，並輸入驗證器 App 的 6 位數字（這次改到重要設定或玩家已擁有的造型）。'
      : '下一步：到「發布核准」輸入確認碼，不需要驗證器。',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Why the game would refuse to publish this content, or null: the errors of the review's dry run. */
export function refusedContent(validation) {
  const errors = validation?.ok ? (validation.data?.errors ?? []) : [];
  if (!errors.length) return null;
  const more = errors.length > 20 ? [`⋯⋯還有 ${errors.length - 20} 個問題`] : [];
  return ['這些內容現在不能發布，請修正後再送審：', ...errors.slice(0, 20).map((e) => `✗ ${e}`), ...more].join('\n');
}
