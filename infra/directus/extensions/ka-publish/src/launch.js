/**
 * 全部上架: one tick on a bank import approves every finished draft of the shop, the store products, the achievements
 * and the missions, and turns on the features they need (Owner 2026-12-22). Drafts whose art has not arrived stay
 * drafts and are listed. Nothing reaches players until a release is approved and published.
 */

/** The features this catalog needs. Everything here can be switched off again in 設定. */
export const LAUNCH_FLAGS = [
  'aiQuestionsRanked',
  'cosmeticAssets',
  'opponentCosmetics',
  'achievementRewards',
  'missions',
  'friends',
  'categorySurvival',
];

/** Types the app draws without a picture from the CMS. */
const NO_ART = new Set(['title', 'bundle']);

/** Splits the shop's drafts: ready to sell, still waiting for art, or a retired type. */
export function launchShop(rows, bundledArt) {
  const out = { approve: [], waiting: [], retire: [] };
  const live = new Set(rows.filter((r) => r.status === 'approved').map((r) => r.id));
  for (const r of rows) {
    if (r.status !== 'draft') continue;
    if (r.type === 'home_theme') out.retire.push(r.id);
    else if (NO_ART.has(r.type) || r.asset_version || bundledArt.has(r.asset_id)) out.approve.push(r);
    else out.waiting.push(r);
  }
  // a bundle goes on sale only with everything inside it
  const ready = new Set([...live, ...out.approve.filter((r) => r.type !== 'bundle').map((r) => r.id)]);
  const short = out.approve.filter((r) => r.type === 'bundle' && !(r.bundle_items ?? []).every((i) => ready.has(i)));
  out.waiting.push(...short);
  out.approve = out.approve.filter((r) => !short.includes(r)).map((r) => r.id);
  return out;
}

/** Drafts of store products whose items are all on sale or unlockable after this launch. */
export function launchProducts(rows, readyItems) {
  const drafts = rows.filter((r) => r.status === 'draft');
  const ok = (r) => (r.items ?? []).every((i) => readyItems.has(i));
  return { approve: drafts.filter(ok).map((r) => r.id), waiting: drafts.filter((r) => !ok(r)) };
}

const TYPE = {
  emote_pack: '表情包',
  profile_background: '玩家檔案背景',
  battle_background: '對戰背景',
  vs_banner: '對戰橫幅',
  answer_effect: '答對特效',
  victory_animation: '勝利動畫',
  tug_pet: '拔河動物',
  avatar: '頭像',
  frame: '頭像框',
  nameplate: '名牌',
  bundle: '組合包',
};

export function launchReport(r) {
  const waiting = new Map();
  for (const w of r.waiting) waiting.set(w.type, (waiting.get(w.type) ?? 0) + 1);
  return [
    `已核准：造型館物品 ${r.items} 件、儲值商品 ${r.products} 個、成就 ${r.achievements} 個、任務 ${r.missions} 個。`,
    r.flags.length ? `已打開功能：${r.flags.map((f) => `flags.${f}`).join('、')}。` : '',
    r.retired ? `已停用不再使用的首頁主題 ${r.retired} 個。` : '',
    waiting.size
      ? `還沒有圖、先留在草稿：${[...waiting].map(([t, n]) => `${TYPE[t] ?? t} ${n} 件`).join('、')}。圖核准後再把物品改成「已核准」。`
      : '',
    r.productsWaiting ? `儲值商品 ${r.productsWaiting} 個先留在草稿：裡面有還沒上架的造型。` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
