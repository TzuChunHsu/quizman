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

/** The launch price of the shelf rows that are already approved: [type, rarity, old price, new price] in 汪鑽. */
const REPRICE = [
  ['avatar', 'epic', 180, 200],
  ['frame', 'epic', 220, 260],
  ['nameplate', 'epic', 220, 260],
];

/** The themes of the imported avatars, as their placeholder names carry them. */
const THEME = {
  Arts: '藝文',
  Breeds: '名犬名貓',
  Cafe: '咖啡館',
  Cozy: '居家',
  Editorial: '生活風',
  Fantasy: '奇幻',
  Festival: '節慶',
  Food: '美食',
  Profession: '職人',
  Scifi: '科幻',
  Sports: '運動',
  Travel: '旅行',
};
const RARITY = { common: '普通', rare: '稀有', epic: '史詩', legendary: '傳說' };

/**
 * New prices and names for the rows the CMS already has (Owner 2026-12-22). Only a value nobody changed is replaced:
 * the old launch price, and the English placeholder names of the art import ("Frame Rare 012"). `seeds` are the shop
 * rows of schema/seed-items.json; the legendary ones there turn a locked item into one on sale or in a pack.
 */
export function relabelShop(rows, seeds) {
  const wave = new Map(seeds.filter((s) => /-legendary-\d+$/.test(s.id)).map((s) => [s.id, s]));
  const bundles = new Map(seeds.filter((s) => s.type === 'bundle').map((s) => [s.id, s]));
  const out = [];
  for (const r of rows) {
    if (r.status === 'retired') continue;
    const patch = {};
    const placeholder = /^\w+ (\w+)[A-Za-z ]* (\d+)$/.exec(r.name ?? '');
    const seed = wave.get(r.id);
    if (placeholder) {
      patch.name =
        seed?.name ?? `${THEME[placeholder[1]] ?? RARITY[r.rarity] ?? ''}${TYPE[r.type] ?? '造型'} ${placeholder[2]}`;
      if (seed) {
        for (const k of ['description', 'currency', 'price', 'shop_section', 'rotation_weight'])
          if (seed[k] !== undefined) patch[k] = seed[k];
        patch.acquisition = seed.acquisition;
        patch.unlock_only = seed.unlock_only === true;
      }
    }
    const next = REPRICE.find(
      ([t, q, old]) => r.type === t && r.rarity === q && r.currency === 'gems' && r.price === old,
    );
    if (next) patch.price = next[3];
    // a bundle nobody approved yet follows the price of its parts
    if (r.status === 'draft' && bundles.has(r.id) && r.price !== bundles.get(r.id).price)
      patch.price = bundles.get(r.id).price;
    if (patch.price !== undefined) patch.price_version = (r.price_version ?? 1) + 1;
    if (Object.keys(patch).length) out.push({ id: r.id, patch });
  }
  return out;
}

export function launchReport(r) {
  const waiting = new Map();
  for (const w of r.waiting) waiting.set(w.type, (waiting.get(w.type) ?? 0) + 1);
  return [
    `已核准：造型館物品 ${r.items} 件、儲值商品 ${r.products} 個、成就 ${r.achievements} 個、任務 ${r.missions} 個。`,
    r.relabelled ? `已換成正式名稱與新售價：${r.relabelled} 件（你自己改過的不會動）。` : '',
    r.art?.link.length ? `已裝上新圖：${r.art.link.length} 件。` : '',
    r.art?.rendering ? `還有 ${r.art.rendering} 個素材正在產生尺寸，過幾分鐘再勾一次「全部商品與玩法上架」。` : '',
    r.art?.failed.length ? `處理失敗、請到「外觀素材」看原因：${r.art.failed.join('、')}。` : '',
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
