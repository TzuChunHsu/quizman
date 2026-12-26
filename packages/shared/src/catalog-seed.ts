/**
 * Operations-ready launch catalog (docs/ECONOMY_CATALOG.md): the Owner-approved starting prices, the title catalog
 * and the mission pool, as data. tools/catalog/generate-seed.ts turns it into CMS draft rows
 * (infra/directus/schema/seed-items.json); a unit test keeps the two in step. Everything here only fills CMS drafts:
 * nothing reaches players until the Owner approves the rows and publishes a release.
 */
import { DEFAULT_XP_RULES } from '@ka/game-engine';
import { TUG_PETS } from './cosmetics/tug-pets';
import { PLANNED_ITEMS, THEME_SETS } from './planned-items';
import { DEFAULT_STORE_PRODUCTS } from './config/schema';
import { LEGENDARY_ACHIEVEMENT_ITEMS, type AchievementDef } from './achievements';
import type { MissionDef } from './missions';

export type SeedCurrency = 'coins' | 'gems';
export type SeedRarity = 'common' | 'rare' | 'epic' | 'legendary' | 'limited';
export interface SeedPrice {
  currency: SeedCurrency;
  price: number;
}

/**
 * Starting prices by type and rarity (operations-ready §4, approved by the Owner on 2026-12-18). null = not sold
 * (achievement- or event-only). A type missing a rarity has no item of that rarity at launch.
 */
export const PRICE_TABLE: Record<string, Partial<Record<SeedRarity, SeedPrice | null>>> = {
  avatar: {
    common: { currency: 'coins', price: 300 },
    rare: { currency: 'coins', price: 1200 },
    epic: { currency: 'gems', price: 200 },
    legendary: null,
  },
  frame: {
    common: { currency: 'coins', price: 300 },
    rare: { currency: 'coins', price: 1500 },
    epic: { currency: 'gems', price: 260 },
    legendary: null,
  },
  nameplate: {
    common: { currency: 'coins', price: 300 },
    rare: { currency: 'coins', price: 1500 },
    epic: { currency: 'gems', price: 260 },
    legendary: null,
  },
  title: { common: { currency: 'coins', price: 200 }, rare: { currency: 'coins', price: 800 } },
  emote_pack: {
    common: { currency: 'coins', price: 400 },
    rare: { currency: 'coins', price: 1800 },
    epic: { currency: 'gems', price: 260 },
  },
  profile_background: {
    common: { currency: 'coins', price: 500 },
    rare: { currency: 'coins', price: 2000 },
    epic: { currency: 'gems', price: 300 },
    legendary: { currency: 'gems', price: 680 },
  },
  battle_background: {
    common: { currency: 'coins', price: 600 },
    rare: { currency: 'coins', price: 2200 },
    epic: { currency: 'gems', price: 320 },
    legendary: { currency: 'gems', price: 680 },
  },
  vs_banner: {
    common: { currency: 'coins', price: 400 },
    rare: { currency: 'coins', price: 1800 },
    epic: { currency: 'gems', price: 280 },
    legendary: { currency: 'gems', price: 680 },
  },
  answer_effect: {
    common: { currency: 'coins', price: 600 },
    rare: { currency: 'coins', price: 2400 },
    epic: { currency: 'gems', price: 350 },
    legendary: { currency: 'gems', price: 680 },
  },
  tug_pet: {
    common: { currency: 'coins', price: 600 },
    rare: { currency: 'coins', price: 1800 },
    epic: { currency: 'gems', price: 320 },
    legendary: { currency: 'gems', price: 680 },
  },
  victory_animation: {
    common: { currency: 'coins', price: 700 },
    rare: { currency: 'coins', price: 2500 },
    epic: { currency: 'gems', price: 380 },
    legendary: { currency: 'gems', price: 680 },
  },
};

/** The free starter item of each always-on slot (經典柯基, 經典銀環, 經典編輯, 我來考考你). */
export const FREE_DEFAULT_ITEMS = [
  'avatar-corgi-classic',
  'frame-classic-silver',
  'nameplate-classic-editorial',
  'title-quiz-you',
];

/** Never sold alone (the starter pack's frame); its row keeps the price it already has. */
export const NOT_SOLD_ALONE = ['frame-geo-neon-corgi'];

/**
 * Bundles cost about 75% of their parts, in 汪鑽 as soon as one part costs 汪鑽. Parts priced in 柯基幣 convert at BUNDLE_COINS_PER_GEM (a planning
 * figure for bundle pricing only, not an exchange the game offers; Owner to confirm).
 */
export const BUNDLE_DISCOUNT = 0.75;
export const BUNDLE_COINS_PER_GEM = 10;
export function bundleGems(parts: readonly SeedPrice[]): number {
  const gems = parts.reduce((n, p) => n + (p.currency === 'gems' ? p.price : p.price / BUNDLE_COINS_PER_GEM), 0);
  return Math.max(1, Math.round((gems * BUNDLE_DISCOUNT) / 10) * 10);
}

/**
 * A set of parts that all cost 柯基幣 costs 柯基幣 too: the discount for parts a player already has needs one currency
 * (services/shop.ts), and nobody has to top up for a set of things they could earn one by one.
 */
export function bundlePrice(parts: readonly SeedPrice[]): SeedPrice {
  if (parts.some((p) => p.currency === 'gems')) return { currency: 'gems', price: bundleGems(parts) };
  const coins = parts.reduce((n, p) => n + p.price, 0);
  return { currency: 'coins', price: Math.max(10, Math.round((coins * BUNDLE_DISCOUNT) / 100) * 100) };
}

export type TitleChannel =
  | 'LEVEL'
  | 'SHOP'
  | 'ACHIEVEMENT'
  | 'MISSION'
  | 'EVENT'
  | 'REDEEM'
  | 'MAIL'
  | 'STARTER_PACK'
  | 'REFERRAL'
  | 'SEASON'
  /** everybody has it from the start */
  | 'DEFAULT';
export interface SeedTitle {
  id: string;
  name: string;
  rarity: SeedRarity;
  /** first channel = where it is mainly obtained; SHOP titles carry a price from PRICE_TABLE */
  acquisition: TitleChannel[];
  description: string;
}

/**
 * About 40 titles (operations-ready §2): a third from achievements, a third from the shop, the rest from missions,
 * events, codes, mail, the starter pack and referrals. Each has a rarity and a badge icon (asset id = its id).
 */
export const TITLE_CATALOG: readonly SeedTitle[] = [
  // level rewards (config xp.itemRewards)
  { id: 'title-rookie-star', name: '出道新星', rarity: 'common', acquisition: ['LEVEL'], description: '等級 6 的獎勵' },
  {
    id: 'title-stage-regular',
    name: '舞台常客',
    rarity: 'rare',
    acquisition: ['LEVEL'],
    description: '等級 18 的獎勵',
  },
  {
    id: 'title-quiz-veteran',
    name: '答題老江湖',
    rarity: 'epic',
    acquisition: ['LEVEL'],
    description: '等級 24 的獎勵',
  },
  { id: 'title-living-legend', name: '活傳說', rarity: 'epic', acquisition: ['LEVEL'], description: '等級 30 的獎勵' },
  {
    id: 'title-chest-hunter',
    name: '寶藏獵人',
    rarity: 'epic',
    acquisition: ['LEVEL'],
    description: '經典闖關寶箱限定稱號',
  },
  // the free title everybody starts with, then 13 from achievements (TITLE_REWARDS; the shop sold them before 2026-12-24)
  {
    id: 'title-quiz-you',
    name: '我來考考你',
    rarity: 'common',
    acquisition: ['DEFAULT'],
    description: '每位玩家都有的起手稱號',
  },
  {
    id: 'title-studied-today',
    name: '今天有讀書',
    rarity: 'common',
    acquisition: ['ACHIEVEMENT'],
    description: '連續 7 天上線遊玩',
  },
  {
    id: 'title-almost-there',
    name: '差一點就會了',
    rarity: 'common',
    acquisition: ['ACHIEVEMENT'],
    description: '累計作答 1,000 題',
  },
  {
    id: 'title-i-know-this',
    name: '這題我真的會',
    rarity: 'rare',
    acquisition: ['ACHIEVEMENT'],
    description: '經典闖關單場連續答對 10 題',
  },
  {
    id: 'title-mrt-map',
    name: '捷運活地圖',
    rarity: 'common',
    acquisition: ['ACHIEVEMENT'],
    description: '完成主題挑戰 25 場',
  },
  {
    id: 'title-night-market-foodie',
    name: '夜市美食家',
    rarity: 'common',
    acquisition: ['ACHIEVEMENT'],
    description: '逛三園累計通過 100 個答案',
  },
  {
    id: 'title-boba-lover',
    name: '珍奶續命',
    rarity: 'common',
    acquisition: ['ACHIEVEMENT'],
    description: '累計活躍 14 天',
  },
  {
    id: 'title-guess-master',
    name: '猜題高手',
    rarity: 'rare',
    acquisition: ['ACHIEVEMENT'],
    description: '主題挑戰選擇題累計答對 500 題',
  },
  {
    id: 'title-last-second',
    name: '最後一秒才作答',
    rarity: 'common',
    acquisition: ['ACHIEVEMENT'],
    description: '完成 50 場經典模式',
  },
  {
    id: 'title-calm-player',
    name: '淡定作答',
    rarity: 'rare',
    acquisition: ['ACHIEVEMENT'],
    description: '完成排位競技 25 場',
  },
  {
    id: 'title-trivia-fan',
    name: '冷知識迷',
    rarity: 'rare',
    acquisition: ['ACHIEVEMENT'],
    description: '完成單人挑戰 50 場',
  },
  {
    id: 'title-history-buff',
    name: '歷史通',
    rarity: 'rare',
    acquisition: ['ACHIEVEMENT'],
    description: '主題挑戰累計答對 2,500 題',
  },
  {
    id: 'title-movie-buff',
    name: '電影迷',
    rarity: 'common',
    acquisition: ['ACHIEVEMENT'],
    description: '完成 50 場主題挑戰',
  },
  {
    id: 'title-geography',
    name: '地圖行家',
    rarity: 'common',
    acquisition: ['ACHIEVEMENT'],
    description: '主題挑戰累計答對 500 題',
  },
  // achievements (14; achievements.ts rewards these ids)
  {
    id: 'title-hundred-right',
    name: '百題達人',
    rarity: 'common',
    acquisition: ['ACHIEVEMENT'],
    description: '累積答對 100 題',
  },
  {
    id: 'title-thousand-right',
    name: '千題達人',
    rarity: 'rare',
    acquisition: ['ACHIEVEMENT'],
    description: '累積答對 1,000 題',
  },
  {
    id: 'title-human-encyclopedia',
    name: '人形百科',
    rarity: 'epic',
    acquisition: ['ACHIEVEMENT'],
    description: '累積答對 5,000 題',
  },
  {
    id: 'title-knowledge-king',
    name: '知識王者',
    rarity: 'legendary',
    acquisition: ['ACHIEVEMENT'],
    description: '累積答對 10,000 題',
  },
  {
    id: 'title-typist',
    name: '打字快手',
    rarity: 'rare',
    acquisition: ['ACHIEVEMENT'],
    description: '打字玩法累積答對 500 題',
  },
  {
    id: 'title-iron-examinee',
    name: '鋼鐵選手',
    rarity: 'legendary',
    acquisition: ['ACHIEVEMENT'],
    description: '經典模式闖過第 20 關',
  },
  {
    id: 'title-model-student',
    name: '模範生',
    rarity: 'rare',
    acquisition: ['ACHIEVEMENT'],
    description: '累積 10 個主題難度拿到三星',
  },
  {
    id: 'title-nine-star',
    name: '九星選手',
    rarity: 'epic',
    acquisition: ['ACHIEVEMENT'],
    description: '精通 5 個主題的九顆星',
  },
  {
    id: 'title-ranked-regular',
    name: '排位常客',
    rarity: 'rare',
    acquisition: ['ACHIEVEMENT'],
    description: '排位累積 10 勝',
  },
  {
    id: 'title-streak-ender',
    name: '連勝終結者',
    rarity: 'epic',
    acquisition: ['ACHIEVEMENT'],
    description: '終結對手連勝 10 次',
  },
  {
    id: 'title-class-star',
    name: '班上風雲人物',
    rarity: 'rare',
    acquisition: ['ACHIEVEMENT'],
    description: '好友房玩滿 10 場',
  },
  {
    id: 'title-park-walker',
    name: '逛三園達人',
    rarity: 'rare',
    acquisition: ['ACHIEVEMENT'],
    description: '逛三園玩滿 50 場',
  },
  {
    id: 'title-attendance',
    name: '天天登場',
    rarity: 'epic',
    acquisition: ['ACHIEVEMENT'],
    description: '連續登入 30 天',
  },
  {
    id: 'title-collector',
    name: '收藏家',
    rarity: 'epic',
    acquisition: ['ACHIEVEMENT'],
    description: '擁有 50 件外觀',
  },
  // missions, events, codes, mail, starter pack, referrals (12)
  {
    id: 'title-daily-diligent',
    name: '每日勤學',
    rarity: 'rare',
    acquisition: ['MISSION'],
    description: '週任務「本週答對 400 題」的獎勵',
  },
  {
    id: 'title-mission-pro',
    name: '任務達人',
    rarity: 'rare',
    acquisition: ['MISSION'],
    description: '週任務「本週玩 35 場」的獎勵',
  },
  {
    id: 'title-weekly-champion',
    name: '週任務王',
    rarity: 'rare',
    acquisition: ['MISSION'],
    description: '完成全部週任務的輪替獎勵之一',
  },
  { id: 'title-early-bird', name: '晨間先鋒', rarity: 'rare', acquisition: ['EVENT'], description: '活動限定' },
  { id: 'title-night-owl', name: '深夜玩家', rarity: 'rare', acquisition: ['EVENT'], description: '活動限定' },
  { id: 'title-festival', name: '節慶玩家', rarity: 'rare', acquisition: ['EVENT'], description: '節慶活動限定' },
  { id: 'title-founder', name: '初代玩家', rarity: 'limited', acquisition: ['EVENT'], description: '上線紀念活動限定' },
  { id: 'title-lucky', name: '今天手氣好', rarity: 'common', acquisition: ['EVENT'], description: '活動限定' },
  { id: 'title-community', name: '社群夥伴', rarity: 'rare', acquisition: ['REDEEM'], description: '社群兌換碼限定' },
  {
    id: 'title-friend-maker',
    name: '揪團王',
    rarity: 'rare',
    acquisition: ['REFERRAL'],
    description: '好友集結大作戰的獎勵',
  },
  { id: 'title-welcome', name: '新生報到', rarity: 'common', acquisition: ['MAIL'], description: '歡迎信的獎勵' },
  {
    id: 'title-quiz-buddy',
    name: '考考你好夥伴',
    rarity: 'rare',
    acquisition: ['STARTER_PACK'],
    description: '新手禮包附贈',
  },
];

/** Level rewards (config xp.itemRewards): never sold, granted when the player opens that level. */
export const LEVEL_ITEMS: readonly string[] = DEFAULT_XP_RULES.itemRewards;

/** Items that only come with a store product (config shop.products): 首儲大禮包, 俱樂部月卡 and 皇家典藏箱. */
export const PACK_ONLY_ITEMS: readonly string[] = [
  'tug-pet-golden',
  'tug-pet-cat-black',
  'frame-legendary-156',
  'nameplate-legendary-190',
];

/**
 * Legendary frames and nameplates for sale (Owner 2026-12-22). 93 were drawn and none could be obtained; these are the
 * first wave, looked at one by one. The rest wait: a few new ones a month keep the shelf worth visiting, and some
 * frames have a black edge from a bad cut-out and need a new one first (docs/ART_REQUESTS.md).
 */
export const LEGENDARY_PRICE: SeedPrice = { currency: 'gems', price: 680 };
export const LEGENDARY_WAVE: readonly (readonly [id: string, name: string, description: string])[] = [
  ['frame-legendary-153', '櫻珠花圈', '粉櫻纏著枝條，四顆珍珠。'],
  ['frame-legendary-155', '金橡典藏', '橡葉與橡實的金色雕花。'],
  ['frame-legendary-156', '赤金海潮', '兩道金浪拍上朱紅。'],
  ['frame-legendary-159', '翠藤祕境', '藤蔓爬過綠寶石。'],
  ['nameplate-legendary-156', '翡翠祥雲', '金線勾邊的翡翠雲。'],
  ['nameplate-legendary-157', '日蝕金環', '黑日外圍一圈火光。'],
  ['nameplate-legendary-158', '紫霞星雲', '一整片紫色星雲。'],
  ['nameplate-legendary-159', '沙海銀河', '沙丘上空的銀河。'],
  ['nameplate-legendary-160', '稜光水晶', '水晶折出七色光。'],
  ['nameplate-legendary-161', '銀河之心', '旋臂繞著金色核心。'],
  ['nameplate-legendary-162', '星鯨', '星座連成的鯨魚尾鰭。'],
  ['nameplate-legendary-163', '晨曦聖光', '雲層後面的金色日輪。'],
  ['nameplate-legendary-166', '獅子座', '金線描出的獅子星座。'],
  ['nameplate-legendary-190', '銀河沙漏', '沙漏裡裝著一條銀河。'],
];

/** Ranked season rewards (config rewards.season): never sold, granted when a season reward is opened. */
export const SEASON_ITEMS = [
  {
    id: 'frame-ranked-season',
    type: 'frame',
    name: '賽季榮耀',
    description: '賽季結束時達到金牌以上的頭像框。美術已隨 App 內建。',
    rarity: 'legendary' as SeedRarity,
    sort: 219,
  },
  {
    id: 'nameplate-ranked-season',
    type: 'nameplate',
    name: '賽季榮耀名牌',
    description: '賽季結束時達到鑽石以上的名牌。美術已隨 App 內建。',
    rarity: 'legendary' as SeedRarity,
    sort: 319,
  },
  {
    id: 'frame-ranked-season-2',
    type: 'frame',
    name: '翡翠賽季',
    description: '第二季的賽季頭像框。美術已隨 App 內建。',
    rarity: 'legendary' as SeedRarity,
    sort: 220,
  },
  {
    id: 'nameplate-ranked-season-2',
    type: 'nameplate',
    name: '翡翠賽季名牌',
    description: '第二季的賽季名牌。美術已隨 App 內建。',
    rarity: 'legendary' as SeedRarity,
    sort: 320,
  },
];

/** Where each existing non-title cosmetic can also be obtained besides the shop (operations-ready §5). */
export const EXTRA_CHANNELS: Record<string, TitleChannel[]> = {
  // the weekly chest's fixed rotation (config missions.weeklyDesignatedItems)
  'avatar-corgi-commuter': ['MISSION'],
  'frame-city-night': ['MISSION'],
  'nameplate-knowledge-light': ['MISSION'],
  'profile-bg-taipei-dusk': ['MISSION'],
  'answer-effect-paw-pop': ['MISSION'],
  'vs-banner-spotlight-duel': ['MISSION'],
  'emote-pack-buzzer-moments': ['MISSION'],
  'victory-corgi-jump': ['MISSION'],
  // event channels for future campaigns
  'avatar-corgi-neon': ['EVENT'],
  'battle-bg-star-studio': ['EVENT'],
  // event and code channels for future campaigns
  'avatar-corgi-night-market': ['EVENT'],
  'profile-bg-corgi-meadow': ['EVENT'],
  'answer-effect-boba-bounce': ['REDEEM'],
  'emote-pack-corgi-daily': ['MAIL'],
};

/** Achievement-only legendary items (§1) and the collector theme. */
export const UNLOCK_ONLY_ITEMS: readonly string[] = Object.values(LEGENDARY_ACHIEVEMENT_ITEMS);

const R = (coins: number) => ({ coins });
const credits1 = { credits: 1 };

/**
 * Launch mission pool (operations-ready §3): 22 daily and 13 weekly. Daily missions pay 40–80 柯基幣 or 1 靈感; weekly
 * missions pay 200–400 柯基幣. Ranked missions are linked-account only (guests cannot play ranked).
 */
export const MISSION_SEED_POOL: readonly MissionDef[] = [
  // daily
  m('daily-games-1', 'DAILY', '暖身一下', '完成 1 場任何模式', 'games', 'ANY', 1, R(40), 20),
  m('daily-games-3', 'DAILY', '連玩三場', '完成 3 場任何模式', 'games', 'ANY', 3, R(50), 15),
  m('daily-games-5', 'DAILY', '今天手感好', '完成 5 場任何模式', 'games', 'ANY', 5, R(80), 8),
  m('daily-classic-2', 'DAILY', '經典闖關', '完成 2 場經典模式', 'games', 'CLASSIC', 2, R(50), 10),
  m('daily-classic-3', 'DAILY', '經典三連', '完成 3 場經典模式', 'games', 'CLASSIC', 3, R(70), 6),
  m('daily-topic-2', 'DAILY', '主題挑戰', '完成 2 場主題挑戰', 'games', 'TOPIC', 2, R(50), 10),
  m('daily-topic-3', 'DAILY', '主題三連', '完成 3 場主題挑戰', 'games', 'TOPIC', 3, R(70), 6),
  m('daily-correct-20', 'DAILY', '答對 20 題', '任何模式累積答對 20 題', 'correct', 'ANY', 20, R(60), 12),
  m('daily-correct-30', 'DAILY', '答對 30 題', '任何模式累積答對 30 題', 'correct', 'ANY', 30, credits1, 8),
  m('daily-correct-40', 'DAILY', '答對 40 題', '任何模式累積答對 40 題', 'correct', 'ANY', 40, R(80), 6),
  m(
    'daily-classic-correct-15',
    'DAILY',
    '經典答對 15 題',
    '經典模式累積答對 15 題',
    'correct',
    'CLASSIC',
    15,
    R(50),
    8,
  ),
  m('daily-topic-correct-15', 'DAILY', '主題答對 15 題', '主題挑戰累積答對 15 題', 'correct', 'TOPIC', 15, R(50), 8),
  m('daily-typed-10', 'DAILY', '打字答對 10 題', '打字題累積答對 10 題', 'typedCorrect', 'ANY', 10, R(60), 8),
  m('daily-typed-20', 'DAILY', '打字答對 20 題', '打字題累積答對 20 題', 'typedCorrect', 'ANY', 20, credits1, 4),
  m('daily-stars-3', 'DAILY', '摘下 3 顆星', '主題挑戰拿到 3 顆星（加總）', 'topicStars', 'TOPIC', 3, R(60), 8),
  m('daily-stars-6', 'DAILY', '摘下 6 顆星', '主題挑戰拿到 6 顆星（加總）', 'topicStars', 'TOPIC', 6, credits1, 4),
  m('daily-ranked-games-2', 'DAILY', '排位兩場', '完成 2 場排位', 'games', 'RANKED', 2, R(60), 6, false),
  m('daily-ranked-win-1', 'DAILY', '排位贏一場', '在排位贏 1 場', 'rankedWins', 'ANY', 1, R(70), 5, false),
  m('daily-room-1', 'DAILY', '揪朋友玩', '完成 1 場好友房', 'roomGames', 'ANY', 1, R(60), 5),
  m('daily-survival-1', 'DAILY', '逛三園', '完成 1 場逛三園', 'survivalGames', 'ANY', 1, R(60), 5),
  m('daily-ad-1', 'DAILY', '看支廣告領獎', '看 1 次獎勵廣告', 'rewardedAds', 'ANY', 1, R(40), 4),
  m('daily-revive-1', 'DAILY', '再來一次', '在經典模式用 1 次免費復活', 'freeRevives', 'ANY', 1, R(40), 3),
  // weekly
  m('weekly-games-20', 'WEEKLY', '本週玩 20 場', '完成 20 場任何模式', 'games', 'ANY', 20, R(300), 15),
  m(
    'weekly-games-35',
    'WEEKLY',
    '本週玩 35 場',
    '完成 35 場任何模式',
    'games',
    'ANY',
    35,
    { coins: 400, items: ['title-mission-pro'] },
    6,
  ),
  m('weekly-correct-200', 'WEEKLY', '本週答對 200 題', '任何模式累積答對 200 題', 'correct', 'ANY', 200, R(300), 12),
  m(
    'weekly-correct-400',
    'WEEKLY',
    '本週答對 400 題',
    '任何模式累積答對 400 題',
    'correct',
    'ANY',
    400,
    { coins: 400, items: ['title-daily-diligent'] },
    6,
  ),
  m('weekly-classic-10', 'WEEKLY', '經典十場', '完成 10 場經典模式', 'games', 'CLASSIC', 10, R(300), 10),
  m('weekly-topic-10', 'WEEKLY', '主題十場', '完成 10 場主題挑戰', 'games', 'TOPIC', 10, R(300), 10),
  m('weekly-typed-80', 'WEEKLY', '打字答對 80 題', '打字題累積答對 80 題', 'typedCorrect', 'ANY', 80, R(300), 8),
  m('weekly-stars-20', 'WEEKLY', '摘下 20 顆星', '主題挑戰拿到 20 顆星（加總）', 'topicStars', 'TOPIC', 20, R(300), 8),
  m('weekly-ranked-wins-5', 'WEEKLY', '排位五勝', '在排位贏 5 場', 'rankedWins', 'ANY', 5, R(400), 6, false),
  m(
    'weekly-streak-break-1',
    'WEEKLY',
    '終結連勝',
    '在排位終結對手的連勝 1 次',
    'streakBreaks',
    'ANY',
    1,
    R(300),
    3,
    false,
  ),
  m('weekly-room-5', 'WEEKLY', '好友房五場', '完成 5 場好友房', 'roomGames', 'ANY', 5, R(300), 5),
  m('weekly-survival-5', 'WEEKLY', '逛三園五場', '完成 5 場逛三園', 'survivalGames', 'ANY', 5, R(300), 5),
  m('weekly-ads-5', 'WEEKLY', '看廣告五次', '看 5 次獎勵廣告', 'rewardedAds', 'ANY', 5, R(200), 3),
];

function m(
  missionId: string,
  period: MissionDef['period'],
  title: string,
  description: string,
  metric: MissionDef['metric'],
  scope: MissionDef['scope'],
  target: number,
  reward: MissionDef['reward'],
  weight: number,
  guests = true,
): MissionDef {
  return { missionId, period, title, description, metric, scope, target, reward, weight, guests };
}

// ---------------------------------------------------------------------------------------------------------------
// CMS draft rows (infra/directus/schema/seed-items.json)
// ---------------------------------------------------------------------------------------------------------------

export interface SeedRow {
  collection: string;
  source?: string;
  /** fields setup fills on an existing draft row while they are still empty (ka-publish setup.js) */
  fill?: string[];
  item: Record<string, unknown>;
}
export interface SeedFile {
  note: string;
  items: SeedRow[];
}

/** Fields of ka_shop_items the operations-ready catalog fills on existing draft rows. */
export const SHOP_FILL_FIELDS = [
  'price',
  'currency',
  'is_default',
  'unlock_only',
  'acquisition',
  'shop_section',
  'rotation_weight',
  'bundle_items',
] as const;

const ROTATION_WEIGHT: Partial<Record<SeedRarity, number>> = { rare: 10, epic: 6, legendary: 3 };

/** The price a type and rarity sells for; null = not sold; throws when the table has no entry. */
export function seedPrice(type: string, rarity: SeedRarity): SeedPrice | null {
  const row = PRICE_TABLE[type];
  if (!row || !(rarity in row)) throw new Error(`no launch price for ${type}/${rarity}`);
  return row[rarity] ?? null;
}

/** Commercial fields for one shop row (price, section, channels) from the tables above. */
export function shopTerms(
  item: { id: string; type: string; rarity: SeedRarity; bundle_items?: string[] },
  priceOf: (id: string) => SeedPrice | null,
): Record<string, unknown> {
  if (LEVEL_ITEMS.includes(item.id)) return { unlock_only: true, acquisition: ['LEVEL'] };
  if (PACK_ONLY_ITEMS.includes(item.id)) return { unlock_only: true, acquisition: ['STARTER_PACK'] };
  if (SEASON_ITEMS.some((x) => x.id === item.id)) return { unlock_only: true, acquisition: ['SEASON'] };
  if (FREE_DEFAULT_ITEMS.includes(item.id)) return { is_default: true, price: null, currency: null };
  const extra = EXTRA_CHANNELS[item.id] ?? [];
  if (item.type === 'bundle') {
    const parts = (item.bundle_items ?? []).map((id) => {
      const p = priceOf(id);
      if (!p) throw new Error(`bundle ${item.id}: part ${id} has no price`);
      return p;
    });
    return { ...bundlePrice(parts), shop_section: 'BUNDLE', acquisition: ['SHOP', ...extra] };
  }
  if (item.type === 'title') {
    const t = TITLE_CATALOG.find((x) => x.id === item.id);
    if (!t) throw new Error(`title ${item.id} is not in TITLE_CATALOG`);
    if (t.acquisition[0] !== 'SHOP') return { unlock_only: true, acquisition: t.acquisition };
  }
  const price = LEGENDARY_WAVE.some(([id]) => id === item.id) ? LEGENDARY_PRICE : seedPrice(item.type, item.rarity);
  if (!price)
    return {
      unlock_only: true,
      acquisition: ['ACHIEVEMENT', ...extra],
    };
  const rotating = ROTATION_WEIGHT[item.rarity] !== undefined && item.type !== 'title';
  return {
    ...price,
    acquisition: ['SHOP', ...extra],
    shop_section: rotating ? 'ROTATION' : 'PERMANENT',
    ...(rotating ? { rotation_weight: ROTATION_WEIGHT[item.rarity] } : {}),
  };
}

const reward = (r: { coins?: number; credits?: number; gems?: number; items?: string[] } | null) => ({
  reward_coins: r?.coins ?? null,
  reward_credits: r?.credits ?? null,
  reward_gems: r?.gems ?? null,
  reward_items: r?.items?.length ? r.items : null,
});

/**
 * The seed file with the operations-ready catalog applied: prices and channels on existing shop rows (as fill-seeds,
 * so a value the Owner already entered is never overwritten), new title rows, and the achievement and
 * mission drafts. Deterministic: running it twice gives the same file.
 */
/**
 * Launch notices (operations-ready §7 and §10). Seeded as CMS drafts: nothing reaches players until the Owner
 * approves the rows and publishes a release. Fixed ids keep setup from creating a second copy. The login popup
 * needs an end time; the Owner moves it to about two weeks after the launch date.
 */
export const SUPPORT_EMAIL = 'hello@codegi.org';
export const LAUNCH_ANNOUNCEMENTS: readonly Record<string, unknown>[] = [
  {
    id: '6f1d0c5e-0060-4a00-8000-000000000001',
    title: '考考你正式上線！',
    body: `歡迎來到考考你！每天挑戰經典題、主題挑戰和好友對戰，累積柯基幣換造型。遇到問題請寫信到 ${SUPPORT_EMAIL}，我們會盡快回覆。`,
    category: 'NOTICE',
    priority: 100,
    pinned: true,
    home_banner: true,
    popup: true,
    ends_at: '2027-03-31T15:59:59Z',
    status: 'draft',
  },
  {
    id: '6f1d0c5e-0060-4a00-8000-000000000002',
    title: '新手指南：三分鐘上手',
    body: '先玩一局經典模式熟悉規則：答得越快分數越高，連續答對還有連擊加分。主題挑戰可以選喜歡的題材，好友房能和朋友即時對戰。看完教學就出發吧！',
    category: 'NOTICE',
    priority: 80,
    pinned: true,
    action_screen: 'CLASSIC',
    status: 'draft',
  },
  {
    id: '6f1d0c5e-0060-4a00-8000-000000000003',
    title: '每日與每週任務登場',
    body: '每天 3 個每日任務、每週 3 個每週任務，完成後到任務頁領取柯基幣和靈感；全部完成還能打開寶箱。每日任務在台北時間凌晨 0 點更新，每週任務在週一更新。',
    category: 'EVENT',
    priority: 70,
    action_screen: 'MISSIONS',
    status: 'draft',
  },
  {
    id: '6f1d0c5e-0060-4a00-8000-000000000004',
    title: '商店新品上架',
    body: '頭像框、名牌、稱號、背景、表情包和勝利動畫都來了。每日精選每天更換，有折扣時會標出原價；已擁有的造型不會重複販售。先到造型館試穿再決定！',
    category: 'UPDATE',
    priority: 60,
    home_banner: true,
    action_screen: 'SHOP',
    status: 'draft',
  },
  {
    id: '6f1d0c5e-0060-4a00-8000-000000000005',
    title: '兌換碼怎麼用？',
    body: `在設定裡的「兌換碼」輸入官方公布的代碼，就能領取獎勵。每個代碼都有使用期限和次數限制，請只使用考考你官方公布的代碼。有問題請寫信到 ${SUPPORT_EMAIL}。`,
    category: 'NOTICE',
    priority: 50,
    action_screen: 'REDEEM',
    status: 'draft',
  },
];

export function buildCatalogSeed(current: SeedFile, achievements: readonly AchievementDef[]): SeedFile {
  const kept = current.items.filter(
    (r) => !['ka_achievements', 'ka_missions', 'ka_announcements', 'ka_store_products'].includes(r.collection),
  );
  const shopIds = new Set(kept.filter((r) => r.collection === 'ka_shop_items').map((r) => String(r.item.id)));
  const titleRows = TITLE_CATALOG.filter((t) => !shopIds.has(t.id)).map((t, i) => ({
    collection: 'ka_shop_items',
    source: 'catalog-seed',
    item: {
      id: t.id,
      type: 'title',
      name: t.name,
      description: t.description,
      rarity: t.rarity,
      asset_id: t.id,
      sort: 421 + i,
      status: 'draft',
    } as Record<string, unknown>,
  }));
  const seasonRows = SEASON_ITEMS.filter((x) => !shopIds.has(x.id)).map((x) => ({
    collection: 'ka_shop_items',
    source: 'catalog-seed',
    item: { ...x, asset_id: x.id, status: 'draft' } as Record<string, unknown>,
  }));
  const legendaryRows = LEGENDARY_WAVE.filter(([id]) => !shopIds.has(id)).map(([id, name, description], n) => ({
    collection: 'ka_shop_items',
    source: 'catalog-seed',
    item: {
      id,
      type: id.startsWith('frame-') ? 'frame' : 'nameplate',
      name,
      description,
      rarity: 'legendary',
      asset_id: id,
      sort: 500 + n,
      status: 'draft',
    } as Record<string, unknown>,
  }));
  const petRows = TUG_PETS.map(([key, name, description, rarity], n) => ({
    collection: 'ka_shop_items',
    source: 'catalog-seed',
    item: {
      id: `tug-pet-${key}`,
      type: 'tug_pet',
      name,
      description,
      rarity,
      asset_id: `tug_pet-${key}`,
      sort: 1300 + n,
      status: 'draft',
    } as Record<string, unknown>,
  })).filter((r) => !shopIds.has(String(r.item.id)));
  // numbered over the whole list, so items added later come after the ones that are there
  const plannedRows = PLANNED_ITEMS.map(([id, type, name, description, rarity], n) => ({
    collection: 'ka_shop_items',
    source: 'catalog-seed',
    item: {
      id,
      type,
      name,
      description,
      rarity,
      asset_id: type === 'tug_pet' ? id.replace('tug-pet-', 'tug_pet-') : id,
      sort: 1400 + n,
      status: 'draft',
    } as Record<string, unknown>,
  })).filter((r) => !shopIds.has(String(r.item.id)));
  const setRows = THEME_SETS.filter(([id]) => !shopIds.has(id)).map(([id, name, description, rarity, items], n) => ({
    collection: 'ka_shop_items',
    source: 'catalog-seed',
    item: {
      id,
      type: 'bundle',
      name,
      description,
      rarity,
      asset_id: id,
      sort: 610 + n,
      status: 'draft',
      bundle_items: [...items],
    } as Record<string, unknown>,
  }));
  const shopRows: SeedRow[] = [
    ...kept,
    ...titleRows,
    ...seasonRows,
    ...legendaryRows,
    ...petRows,
    ...plannedRows,
    ...setRows,
  ];
  const plain = (r: SeedRow) => r.item as { id: string; type: string; rarity: SeedRarity; bundle_items?: string[] };
  const priceOf = (id: string): SeedPrice | null => {
    const r = shopRows.find((x) => x.collection === 'ka_shop_items' && x.item.id === id);
    if (!r) return null;
    const it = plain(r);
    if (FREE_DEFAULT_ITEMS.includes(id) || it.type === 'bundle') return null;
    const t = it.type === 'title' ? TITLE_CATALOG.find((x) => x.id === id) : undefined;
    if (t && t.acquisition[0] !== 'SHOP') return null;
    return seedPrice(it.type, it.rarity);
  };
  const items: SeedRow[] = shopRows.map((r) => {
    if (r.collection !== 'ka_shop_items' || NOT_SOLD_ALONE.includes(String(r.item.id))) return r;
    const base = Object.fromEntries(
      Object.entries(r.item).filter(
        ([k]) => !(SHOP_FILL_FIELDS as readonly string[]).includes(k) || k === 'bundle_items',
      ),
    );
    const terms = shopTerms(plain(r), priceOf);
    const item = { ...base, ...Object.fromEntries(Object.entries(terms).filter(([, v]) => v !== null)) };
    const fill = SHOP_FILL_FIELDS.filter((k) => item[k] !== undefined);
    return { ...r, ...(fill.length ? { fill: [...fill] } : {}), item };
  });
  achievements.forEach((a, i) =>
    items.push({
      collection: 'ka_achievements',
      source: 'catalog-seed',
      // drafts created before every achievement paid something get their reward
      fill: Object.keys(reward(a.reward)),
      item: {
        id: a.id,
        version: a.version,
        category: a.category,
        rarity: a.rarity,
        title: a.title,
        description: a.description,
        icon_asset_id: a.iconAssetId,
        hidden: a.hidden,
        metric: a.condition.metric,
        scope: a.condition.scope,
        target: a.condition.target,
        ...reward(a.reward),
        sort: (i + 1) * 10,
        status: 'draft',
      },
    }),
  );
  for (const m of MISSION_SEED_POOL)
    items.push({
      collection: 'ka_missions',
      source: 'catalog-seed',
      item: {
        id: m.missionId,
        period: m.period,
        title: m.title,
        description: m.description,
        metric: m.metric,
        scope: m.scope,
        target: m.target,
        ...reward(m.reward),
        weight: m.weight,
        guests: m.guests,
        status: 'draft',
      },
    });
  DEFAULT_STORE_PRODUCTS.forEach((p, i) =>
    items.push({
      collection: 'ka_store_products',
      source: 'catalog-seed',
      item: {
        id: p.productId,
        kind: p.kind,
        label: p.label,
        note: p.note,
        gems: p.gems,
        bonus_gems: p.bonusGems,
        coins: p.coins,
        credits: p.credits,
        items: [...p.itemIds],
        pass_days: p.passDays,
        purchase_limit: p.purchaseLimit,
        ref_twd: p.refTwd,
        recommended: p.productId === 'quizman.gems.600',
        sort: (i + 1) * 10,
        status: 'draft',
      },
    }),
  );
  for (const a of LAUNCH_ANNOUNCEMENTS)
    items.push({ collection: 'ka_announcements', source: 'catalog-seed', item: { ...a } });
  return { note: current.note, items };
}
