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

// One release transition for personal cosmetics. Match the original version and price only.
// The nine early imported profile scenes have no seed rows, but have explicit IDs in FILE_NAMED.
const PERSONAL_BASE = {
  answer_effect: { common: 600, rare: 2400, epic: 350, legendary: 680 },
  profile_background: { common: 500, rare: 2000, epic: 300, legendary: 680 },
  battle_background: { common: 600, rare: 2200, epic: 320, legendary: 680 },
};
const THEME_BASE = new Map([
  ['bundle-after-school', 1700],
  ['bundle-retro-tv', 1700],
  ['bundle-breakfast-shop', 1300],
  ['bundle-south-beach', 8200],
  ['bundle-snow-cable', 960],
  ['bundle-dragon-hall', 2550],
]);

function personalPrice(row, catalog) {
  if (
    (row.price_version ?? 1) !== 1 ||
    row.unlock_only ||
    row.is_default ||
    !['draft', 'approved'].includes(row.status)
  )
    return;
  const target = catalog.get(row.id);
  if (
    row.type === 'profile_background' &&
    !target &&
    FILE_NAMED.has(row.id) &&
    row.id.startsWith('profile-bg-') &&
    row.rarity === 'common' &&
    row.currency === 'coins' &&
    row.price === 500
  )
    return 400;
  if (
    !target ||
    target.type !== row.type ||
    target.rarity !== row.rarity ||
    target.currency !== row.currency ||
    !(target.price > 0 && target.price < row.price)
  )
    return;
  if (row.type === 'bundle') {
    if (
      THEME_BASE.get(row.id) === row.price &&
      JSON.stringify(row.bundle_items) === JSON.stringify(target.bundle_items)
    )
      return target.price;
  } else if (PERSONAL_BASE[row.type]?.[row.rarity] === row.price) return target.price;
}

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

/** The first backgrounds and emote packs carry their file name as a title: [item id, title in the CMS, title]. */
const FILE_NAMED = new Map(
  [
    ['profile-bg-07-sunset-rooftop-tea', 'Profile Bg 07 Sunset Rooftop Tea', '夕陽露台'],
    ['profile-bg-08-sunlit-library-attic', 'Profile Bg 08 Sunlit Library Attic', '閣樓書房'],
    ['profile-bg-09-lakeside-wooden-pier', 'Profile Bg 09 Lakeside Wooden Pier', '湖畔碼頭'],
    ['profile-bg-10-kyoto-bamboo-courtyard', 'Profile Bg 10 Kyoto Bamboo Courtyard', '竹林庭院'],
    ['profile-bg-11-european-bakery-window', 'Profile Bg 11 European Bakery Window', '街角麵包店'],
    ['profile-bg-12-starlit-camping-meadow', 'Profile Bg 12 Starlit Camping Meadow', '星空露營'],
    ['profile-bg-13-coastal-train-platform', 'Profile Bg 13 Coastal Train Platform', '海岸月台'],
    ['profile-bg-14-lantern-harbor-festival', 'Profile Bg 14 Lantern Harbor Festival', '天燈漁港'],
    ['profile-bg-pb-13', 'Profile Bg Pb 13', '窗邊貓咪'],
    ['emote-pack-set01-corgi-buzzer', 'Emote Pack Set01 Corgi Buzzer', '柯基搶答王'],
    ['emote-pack-set02-corgi-daily', 'Emote Pack Set02 Corgi Daily', '柯基的一天'],
    ['emote-pack-set03-shiba-attitude', 'Emote Pack Set03 Shiba Attitude', '柴犬有態度'],
    ['emote-pack-set04-tabby-foodie', 'Emote Pack Set04 Tabby Foodie', '虎斑貓吃貨'],
    ['emote-pack-set05-blackcat-prestige', 'Emote Pack Set05 Blackcat Prestige', '黑貓貴公子'],
    ['emote-pack-set06-calico-sass', 'Emote Pack Set06 Calico Sass', '三花貓傲嬌'],
    ['frame-geo-neon-corgi', '冰晶之翼', '汪掌桂冠'],
    // name plates with a new picture (round 7 of the shop art, 2026-12-25)
    ['nameplate-common-041', '普通名牌 041', '海角燈塔'],
    ['nameplate-common-043', '普通名牌 043', '稻田風車'],
    ['nameplate-common-045', '普通名牌 045', '雨夜窗邊'],
    ['emote-pack-set07-samoyed-cheer', 'Emote Pack Set07 Samoyed Cheer', '薩摩耶加油'],
    ['emote-pack-set08-husky-drama', 'Emote Pack Set08 Husky Drama', '哈士奇小劇場'],
    ['emote-pack-set09-frenchie-cool', 'Emote Pack Set09 Frenchie Cool', '法鬥耍酷'],
    ['emote-pack-set10-brainiac-cats', 'Emote Pack Set10 Brainiac Cats', '學霸貓咪'],
  ].map(([id, was, name]) => [id, { was, name }]),
);

/**
 * New prices and names for the rows the CMS already has (Owner 2026-12-22). Only a value nobody changed is replaced:
 * the old launch price, and the English placeholder names of the art import ("Frame Rare 012"). `seeds` are the shop
 * rows of schema/seed-items.json; the legendary ones there turn a locked item into one on sale or in a pack.
 */
export function relabelShop(rows, seeds) {
  const wave = new Map(seeds.filter((s) => /-legendary-\d+$/.test(s.id)).map((s) => [s.id, s]));
  const catalog = new Map(seeds.map((s) => [s.id, s]));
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
    const named = FILE_NAMED.get(r.id);
    if (named && r.name === named.was) patch.name = named.name;
    const next = REPRICE.find(
      ([t, q, old]) => r.type === t && r.rarity === q && r.currency === 'gems' && r.price === old,
    );
    if (next) patch.price = next[3];
    const personal = seeds.length ? personalPrice(r, catalog) : undefined;
    if (personal !== undefined) patch.price = personal;
    const bundle = catalog.get(r.id);
    if (r.status === 'draft' && bundle?.type === 'bundle' && !THEME_BASE.has(r.id) && r.price !== bundle.price)
      patch.price = bundle.price;
    if (patch.price !== undefined) patch.price_version = (r.price_version ?? 1) + 1;
    if (Object.keys(patch).length) out.push({ id: r.id, patch });
  }
  return out;
}

const WAITS = '素材正在產生尺寸';
/** Whether this import row's 全部上架 still waits for pictures; a row older than three days is left alone. */
export const launchWaits = (row, now) =>
  !!row?.report?.includes(WAITS) && now - new Date(row.date_created).getTime() < 3 * 86_400_000;

export function launchReport(r) {
  const waiting = new Map();
  for (const w of r.waiting) waiting.set(w.type, (waiting.get(w.type) ?? 0) + 1);
  return [
    `已核准：造型館物品 ${r.items} 件、儲值商品 ${r.products} 個、成就 ${r.achievements} 個、任務 ${r.missions} 個。`,
    r.relabelled ? `已換成正式名稱與新售價：${r.relabelled} 件（你自己改過的不會動）。` : '',
    r.art?.link.length ? `已裝上新圖：${r.art.link.length} 件。` : '',
    r.art?.rendering ? `還有 ${r.art.rendering} 個${WAITS}，完成後系統會自動裝上，不用再勾一次。` : '',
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
