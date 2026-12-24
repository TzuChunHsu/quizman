/**
 * Achievements and milestones (handoff D, NEW-PROF-03/04; operations-ready §1). Definitions are typed data with a
 * version, evaluated by the API against server-side statistics only. Conditions come from a fixed whitelist of
 * metrics: no SQL, no scripts.
 *
 * Since the operations-ready release the definitions are published from the CMS (ka_achievements → manifest
 * `achievements` → content.release_catalogs); ACHIEVEMENTS below is the built-in catalog used when a release carries
 * none, and the seed of the CMS collection. A published catalog must keep every built-in id with
 * the same meaning (metric, scope, target), so nobody loses an achievement.
 *
 * Rewards (Owner-approved starting values, operations-ready §1): coins, 靈感, 汪鑽 and cosmetics, claimed once per
 * achievement by the player (POST /v1/me/achievements/:id/claim). Rewards are fixed at unlock. See docs/ACHIEVEMENTS.md.
 */
import { z } from 'zod';
import { RewardSpecZ, type RewardSpec, isEmptyReward } from './rewards';

/** Statistic scopes: everything, one mode, or one mode × answer mode. */
export const STAT_MODES = ['CLASSIC', 'TOPIC', 'RANKED', 'ROOM'] as const;
export type StatMode = (typeof STAT_MODES)[number];
export type StatScope = 'ALL' | StatMode | `${StatMode}:${'MULTIPLE_CHOICE' | 'TEXT_ENTRY'}`;

/** Whitelisted metrics. Each maps to one column or one bounded query in services/api/src/services/stats.ts. */
export const METRICS = [
  'bestStreak',
  'soloGames',
  'typedCorrect',
  'games', // finished solo runs / completed PvP matches the player did not abandon
  'questions', // questions answered (timeouts and passes count; the run had to finish)
  'correct', // correct answers
  'wins', // PvP wins (ranked); rooms have ranks, not wins
  'bestScore', // highest classic score
  'bestLevels', // most classic levels cleared in one run
  'threeStarTiers', // topic × answer mode × difficulty tiers with 3 stars (scope ALL or TOPIC[:mode])
  'nineStarMasteries', // same topic and answer mode, three stars in each of the three difficulties
  // lifetime counters (game.player_counters, migration 0060); scope ALL only
  'dailyChests',
  'survivalWins',
  'survivalAnswers',
  'perfectSolo',
  'survivalGames', // 逛三園 games finished (not abandoned)
  'activeDays', // Taipei days with a settled game or the mission board opened
  'loginStreakBest', // longest run of consecutive active days
  'missionsCompleted', // daily and weekly missions completed
  'weeklyMissionsCompleted', // weekly missions completed
  'streakBreaks', // ranked wins that ended an opponent's win streak (終結連勝)
  'ownedCosmetics', // cosmetics owned, defaults left out
] as const;
export type Metric = (typeof METRICS)[number];
/** Metrics read from game.player_counters (or the inventory); they only exist in scope ALL. */
export const COUNTER_METRICS = [
  'dailyChests',
  'survivalWins',
  'survivalAnswers',
  'perfectSolo',
  'survivalGames',
  'activeDays',
  'loginStreakBest',
  'missionsCompleted',
  'weeklyMissionsCompleted',
  'streakBreaks',
] as const satisfies readonly Metric[];
export const SCOPE_ALL_ONLY: readonly Metric[] = [...COUNTER_METRICS, 'ownedCosmetics', 'soloGames', 'typedCorrect'];

export const ACHIEVEMENT_CATEGORIES = [
  'NEWCOMER',
  'KNOWLEDGE',
  'CLASSIC',
  'TOPIC',
  'RANKED',
  'SOCIAL',
  'GROWTH',
  'COLLECTION',
] as const;
export type AchievementCategory = (typeof ACHIEVEMENT_CATEGORIES)[number];

/** Profile showcase size (NEW-PROF-06). Must match the CHECK in migration 0019. */
export const SHOWCASE_SLOTS = 3;
export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';

export interface Condition {
  metric: Metric;
  scope: StatScope;
  /** unlocked when the metric is at least this value */
  target: number;
}

export interface AchievementDef {
  /** stable id: never reused for a different meaning */
  id: string;
  version: number;
  category: AchievementCategory;
  rarity: Rarity;
  /** i18n key prefix: `${titleKey}.title` / `.desc`; zh-TW defaults below for the API until CMS forms exist */
  title: string;
  description: string;
  /** asset id of the badge art (docs/ASSET_RIGHTS.md); empty until legal art exists */
  iconAssetId: string;
  /** hidden achievements show "???" until unlocked */
  hidden: boolean;
  condition: Condition;
  /** claimed once by the player; null = recognition only */
  reward: RewardSpec | null;
  /** display order inside its category */
  sort?: number;
}

export const ACHIEVEMENTS_VERSION = 3;

/**
 * Titles are earned, never sold (Owner 2026-12-24). These achievements give the 13 titles the shop used to sell, on top
 * of their coins and 汪鑽.
 */
export const TITLE_REWARDS: Readonly<Record<string, string>> = {
  login_7: 'title-studied-today', // 今天有讀書
  questions_1000: 'title-almost-there', // 差一點就會了
  classic_chain_10: 'title-i-know-this', // 這題我真的會
  topic_runs_25: 'title-mrt-map', // 捷運活地圖
  garden_words_100: 'title-night-market-foodie', // 夜市美食家
  days_played_14: 'title-boba-lover', // 珍奶續命
  topic_right_500: 'title-geography', // 地圖行家
  classic_games_50: 'title-last-second', // 最後一秒才作答
  topic_games_50: 'title-movie-buff', // 電影迷
  rank_games_25: 'title-calm-player', // 淡定作答
  topic_choice_500: 'title-guess-master', // 猜題高手
  topic_right_2500: 'title-history-buff', // 歷史通
  solo_50: 'title-trivia-fan', // 冷知識迷
};

const a = (
  id: string,
  category: AchievementCategory,
  rarity: Rarity,
  title: string,
  description: string,
  condition: Condition,
  reward: RewardSpec | null,
  hidden = false,
): AchievementDef => ({
  id,
  version: ACHIEVEMENTS_VERSION,
  category,
  rarity,
  title,
  description,
  iconAssetId: `badge-${id.replace(/_/g, '-')}`,
  hidden,
  condition,
  reward: TITLE_REWARDS[id] ? { ...reward, items: [...(reward?.items ?? []), TITLE_REWARDS[id]] } : reward,
});
const c = (metric: Metric, scope: StatScope, target: number): Condition => ({ metric, scope, target });

/** Achievement-only legendary cosmetics (operations-ready §1, never sold in the shop). */
export const LEGENDARY_ACHIEVEMENT_ITEMS = {
  classic_level_20: 'avatar-corgi-champion', // 冠軍柯基
  streak_breaker_10: 'nameplate-streak-breaker', // 連勝終結
  ranked_wins_100: 'frame-glory-crown', // 榮耀冠冕
} as const;

/** What the three steps of a track pay (Owner 2026-12-22: every achievement gives a reward). */
export const TRACK_REWARDS: readonly [RewardSpec, RewardSpec, RewardSpec] = [
  { coins: 50 },
  { coins: 180, gems: 5 },
  { coins: 400, gems: 20 },
];

function track(
  prefix: string,
  category: AchievementCategory,
  metric: Metric,
  scope: StatScope,
  label: string,
  steps: [number, string][],
) {
  return steps.map(([target, title], index) =>
    a(
      prefix + '_' + target,
      category,
      index === 0 ? 'common' : index === 1 ? 'rare' : 'epic',
      title,
      label.replace('#', String(target)),
      c(metric, scope, target),
      TRACK_REWARDS[Math.min(index, 2) as 0 | 1 | 2],
    ),
  );
}

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  // ---- 新手
  a('first_exam', 'NEWCOMER', 'common', '初次登場', '完成第一場單人挑戰。', c('soloGames', 'ALL', 1), { coins: 50 }),
  a('first_ten_right', 'NEWCOMER', 'common', '漸入佳境', '累計答對 10 題。', c('correct', 'ALL', 10), { coins: 50 }),
  a('first_ranked', 'NEWCOMER', 'common', '排位初登場', '完成第一場排位賽。', c('games', 'RANKED', 1), { coins: 60 }),
  a('first_survival', 'NEWCOMER', 'common', '逛三園新手', '完成第一場逛三園。', c('survivalGames', 'ALL', 1), {
    coins: 60,
  }),
  a('first_mission', 'NEWCOMER', 'common', '任務新手', '完成第一個每日或每週任務。', c('missionsCompleted', 'ALL', 1), {
    coins: 60,
  }),
  a(
    'first_collect',
    'NEWCOMER',
    'common',
    '第一件收藏',
    '擁有第一件外觀（預設外觀不算）。',
    c('ownedCosmetics', 'ALL', 1),
    {
      coins: 50,
    },
  ),
  // ---- 知識
  a('right_100', 'KNOWLEDGE', 'common', '百題通', '累計答對 100 題。', c('correct', 'ALL', 100), {
    coins: 80,
    items: ['title-hundred-right'],
  }),
  a('right_1000', 'KNOWLEDGE', 'rare', '千題達人', '累計答對 1,000 題。', c('correct', 'ALL', 1000), {
    coins: 250,
    items: ['title-thousand-right'],
  }),
  a('right_5000', 'KNOWLEDGE', 'epic', '人體百科', '累計答對 5,000 題。', c('correct', 'ALL', 5000), {
    gems: 30,
    items: ['title-human-encyclopedia'],
  }),
  a('right_10000', 'KNOWLEDGE', 'legendary', '知識王者', '累計答對 10,000 題。', c('correct', 'ALL', 10000), {
    items: ['title-knowledge-king'],
  }),
  a('typist_100', 'KNOWLEDGE', 'rare', '一字不差', '打字玩法累計答對 100 題。', c('typedCorrect', 'ALL', 100), {
    coins: 200,
  }),
  a('typist_500', 'KNOWLEDGE', 'epic', '鍵盤神手', '打字玩法累計答對 500 題。', c('typedCorrect', 'ALL', 500), {
    gems: 30,
    items: ['title-typist'],
  }),
  // ---- 經典
  a('classic_level_5', 'CLASSIC', 'common', '五關過關', '經典模式單局通過 5 關。', c('bestLevels', 'CLASSIC', 5), {
    coins: 80,
  }),
  a('classic_level_10', 'CLASSIC', 'rare', '十關不倒', '經典模式單局通過 10 關。', c('bestLevels', 'CLASSIC', 10), {
    coins: 250,
  }),
  a('classic_level_15', 'CLASSIC', 'rare', '十五關達陣', '經典模式單局通過 15 關。', c('bestLevels', 'CLASSIC', 15), {
    gems: 10,
  }),
  a(
    'classic_level_20',
    'CLASSIC',
    'legendary',
    '闖關鐵人',
    '經典模式單局通過 20 關。',
    c('bestLevels', 'CLASSIC', 20),
    { items: [LEGENDARY_ACHIEVEMENT_ITEMS.classic_level_20, 'title-iron-examinee'] },
    true,
  ),
  a('classic_games_50', 'CLASSIC', 'common', '經典常客', '完成 50 場經典模式。', c('games', 'CLASSIC', 50), {
    coins: 100,
  }),
  a('classic_games_200', 'CLASSIC', 'rare', '經典老手', '完成 200 場經典模式。', c('games', 'CLASSIC', 200), {
    coins: 300,
  }),
  // ---- 主題
  a('three_star_1', 'TOPIC', 'common', '三星全對', '任一主題難度拿到三星。', c('threeStarTiers', 'TOPIC', 1), {
    coins: 60,
  }),
  a('three_star_10', 'TOPIC', 'rare', '模範生', '累計 10 個主題難度拿到三星。', c('threeStarTiers', 'TOPIC', 10), {
    coins: 250,
    items: ['title-model-student'],
  }),
  a('three_star_30', 'TOPIC', 'epic', '三星收藏家', '累計 30 個主題難度拿到三星。', c('threeStarTiers', 'TOPIC', 30), {
    gems: 30,
  }),
  a(
    'topic_mastery_1',
    'TOPIC',
    'rare',
    '九星精通',
    '在同一主題的同一答題模式中，三個難度都獲得三星。',
    c('nineStarMasteries', 'TOPIC', 1),
    { gems: 10 },
  ),
  a('topic_mastery_5', 'TOPIC', 'epic', '五科精通', '累計 5 個主題九星精通。', c('nineStarMasteries', 'TOPIC', 5), {
    gems: 30,
    items: ['title-nine-star'],
  }),
  a('topic_games_50', 'TOPIC', 'common', '主題探索者', '完成 50 場主題挑戰。', c('games', 'TOPIC', 50), { coins: 100 }),
  // ---- 排位
  a('ranked_first_win', 'RANKED', 'common', '初嚐勝利', '贏得第一場排位賽。', c('wins', 'RANKED', 1), { coins: 80 }),
  a('ranked_wins_10', 'RANKED', 'rare', '排位常勝', '贏得 10 場排位賽。', c('wins', 'RANKED', 10), {
    coins: 250,
    items: ['title-ranked-regular'],
  }),
  a('ranked_wins_50', 'RANKED', 'epic', '排位強者', '贏得 50 場排位賽。', c('wins', 'RANKED', 50), { gems: 30 }),
  a('ranked_wins_100', 'RANKED', 'legendary', '榮耀加冕', '贏得 100 場排位賽。', c('wins', 'RANKED', 100), {
    items: [LEGENDARY_ACHIEVEMENT_ITEMS.ranked_wins_100],
  }),
  a('ranked_games_100', 'RANKED', 'rare', '排位百戰', '完成 100 場排位賽。', c('games', 'RANKED', 100), {
    coins: 300,
  }),
  a('streak_breaker_1', 'RANKED', 'common', '終結者登場', '在排位賽終結對手的連勝。', c('streakBreaks', 'ALL', 1), {
    coins: 80,
  }),
  a(
    'streak_breaker_10',
    'RANKED',
    'legendary',
    '連勝終結',
    '在排位賽終結對手連勝 10 次。',
    c('streakBreaks', 'ALL', 10),
    {
      items: [LEGENDARY_ACHIEVEMENT_ITEMS.streak_breaker_10, 'title-streak-ender'],
    },
  ),
  // ---- 好友房與逛三園
  a('room_first', 'SOCIAL', 'common', '好友開局', '完成第一場好友房。', c('games', 'ROOM', 1), { coins: 60 }),
  a('room_10', 'SOCIAL', 'rare', '班上風雲人物', '完成 10 場好友房。', c('games', 'ROOM', 10), {
    coins: 200,
    items: ['title-class-star'],
  }),
  a('room_50', 'SOCIAL', 'epic', '揪團達人', '完成 50 場好友房。', c('games', 'ROOM', 50), { gems: 30 }),
  a('survival_10', 'SOCIAL', 'rare', '逛三園常客', '完成 10 場逛三園。', c('survivalGames', 'ALL', 10), { coins: 200 }),
  a('survival_50', 'SOCIAL', 'epic', '逛三園達人', '完成 50 場逛三園。', c('survivalGames', 'ALL', 50), {
    gems: 30,
    items: ['title-park-walker'],
  }),
  // ---- 成長：連續遊玩、任務、累積
  a('login_3', 'GROWTH', 'common', '三天打卡', '連續 3 天上線遊玩。', c('loginStreakBest', 'ALL', 3), { coins: 60 }),
  a('login_7', 'GROWTH', 'rare', '連戰七日', '連續 7 天上線遊玩。', c('loginStreakBest', 'ALL', 7), { coins: 200 }),
  a('login_30', 'GROWTH', 'epic', '三十日不缺席', '連續 30 天上線遊玩。', c('loginStreakBest', 'ALL', 30), {
    gems: 30,
    items: ['title-attendance'],
  }),
  a('active_days_30', 'GROWTH', 'rare', '老朋友', '累計 30 天上線遊玩。', c('activeDays', 'ALL', 30), { coins: 300 }),
  a('active_days_100', 'GROWTH', 'epic', '百日同行', '累計 100 天上線遊玩。', c('activeDays', 'ALL', 100), {
    gems: 30,
  }),
  a('missions_10', 'GROWTH', 'common', '使命必達', '累計完成 10 個任務。', c('missionsCompleted', 'ALL', 10), {
    coins: 100,
  }),
  a('missions_100', 'GROWTH', 'rare', '任務專家', '累計完成 100 個任務。', c('missionsCompleted', 'ALL', 100), {
    gems: 10,
  }),
  a('missions_500', 'GROWTH', 'epic', '任務大師', '累計完成 500 個任務。', c('missionsCompleted', 'ALL', 500), {
    gems: 30,
  }),
  a(
    'weekly_missions_10',
    'GROWTH',
    'rare',
    '週週有收穫',
    '累計完成 10 個每週任務。',
    c('weeklyMissionsCompleted', 'ALL', 10),
    { coins: 300 },
  ),
  a('questions_1000', 'GROWTH', 'common', '題海入門', '累計作答 1,000 題。', c('questions', 'ALL', 1000), {
    coins: 100,
  }),
  a('questions_5000', 'GROWTH', 'epic', '學海無涯', '累計作答 5,000 題。', c('questions', 'ALL', 5000), { gems: 30 }),
  a('games_200', 'GROWTH', 'rare', '身經百戰', '累計完成 200 場遊戲。', c('games', 'ALL', 200), { coins: 300 }),
  // ---- 收藏
  a('collect_5', 'COLLECTION', 'common', '小小收藏', '擁有 5 件外觀。', c('ownedCosmetics', 'ALL', 5), { coins: 80 }),
  a('collect_20', 'COLLECTION', 'rare', '衣櫃滿滿', '擁有 20 件外觀。', c('ownedCosmetics', 'ALL', 20), { coins: 250 }),
  a('collect_50', 'COLLECTION', 'epic', '收藏家', '擁有 50 件外觀。', c('ownedCosmetics', 'ALL', 50), {
    gems: 30,
    items: ['title-collector'],
  }),
  ...track('solo', 'KNOWLEDGE', 'soloGames', 'ALL', '完成單人挑戰#場。', [
    [10, '獨立作答'],
    [50, '單人常客'],
    [250, '自成一派'],
  ]),
  ...track('perfect', 'KNOWLEDGE', 'perfectSolo', 'ALL', '單人挑戰至少答滿10題且全對，累計#場。', [
    [1, '零失誤'],
    [10, '滴水不漏'],
    [50, '完美主義者'],
  ]),
  ...track('type_right', 'KNOWLEDGE', 'typedCorrect', 'ALL', '打字玩法累計答對#題。', [
    [10, '落筆有據'],
    [1000, '鍵盤快手'],
    [5000, '下筆如神'],
  ]),
  ...track('topic_choice', 'TOPIC', 'correct', 'TOPIC:MULTIPLE_CHOICE', '主題挑戰選擇題累計答對#題。', [
    [50, '刪去法'],
    [500, '精準判斷'],
    [5000, '洞察先機'],
  ]),
  ...track('classic_chain', 'CLASSIC', 'bestStreak', 'CLASSIC', '經典闖關單場連續答對#題。', [
    [5, '一鼓作氣'],
    [10, '勢如破竹'],
    [20, '連環正解'],
  ]),
  ...track('classic_right', 'CLASSIC', 'correct', 'CLASSIC', '經典闖關累計答對#題。', [
    [50, '穩紮穩打'],
    [500, '闖關熟手'],
    [2500, '百戰成鋼'],
  ]),
  ...track('classic_runs', 'CLASSIC', 'games', 'CLASSIC', '完成經典闖關#場。', [
    [5, '初探賽道'],
    [25, '漸入佳境'],
    [100, '百場考驗'],
  ]),
  ...track('topic_chain', 'TOPIC', 'bestStreak', 'TOPIC', '主題挑戰單場連續答對#題。', [
    [3, '切入重點'],
    [5, '熟門熟路'],
    [10, '專業領域'],
  ]),
  ...track('topic_right', 'TOPIC', 'correct', 'TOPIC', '主題挑戰累計答對#題。', [
    [50, '略知一二'],
    [500, '深入研究'],
    [2500, '博學多聞'],
  ]),
  ...track('topic_runs', 'TOPIC', 'games', 'TOPIC', '完成主題挑戰#場。', [
    [5, '初選主題'],
    [25, '主題探索者'],
    [100, '百場專研'],
  ]),
  ...track('topic_type', 'TOPIC', 'correct', 'TOPIC:TEXT_ENTRY', '主題挑戰打字累計答對#題。', [
    [10, '手寫答案'],
    [50, '專題筆記'],
    [250, '寫出專業'],
  ]),
  ...track('rank_right', 'RANKED', 'correct', 'RANKED', '排位競技累計答對#題。', [
    [50, '迎戰'],
    [500, '強敵環伺'],
    [2500, '臨場不亂'],
  ]),
  ...track('rank_games', 'RANKED', 'games', 'RANKED', '完成排位競技#場。', [
    [5, '新秀登場'],
    [25, '競技常客'],
    [250, '久經沙場'],
  ]),
  ...track('rank_break', 'RANKED', 'streakBreaks', 'ALL', '排位終結對手連勝#次。', [
    [3, '攔截者'],
    [5, '逆風阻擊'],
    [25, '連勝剋星'],
  ]),
  ...track('room_right', 'SOCIAL', 'correct', 'ROOM', '好友房累計答對#題。', [
    [10, '好友切磋'],
    [100, '聚會焦點'],
    [500, '壓軸好手'],
  ]),
  ...track('room_sessions', 'SOCIAL', 'games', 'ROOM', '完成好友房對戰#場。', [
    [5, '再約一局'],
    [25, '固定班底'],
    [100, '百場之交'],
  ]),
  ...track('garden_win', 'SOCIAL', 'survivalWins', 'ALL', '逛三園獲勝#場。', [
    [1, '留到最後'],
    [10, '園中常勝'],
    [50, '三園霸主'],
  ]),
  ...track('garden_words', 'SOCIAL', 'survivalAnswers', 'ALL', '逛三園完賽場次中累計通過#個答案。', [
    [10, '接得上'],
    [100, '詞庫充足'],
    [500, '妙語連珠'],
  ]),
  ...track('garden_runs', 'SOCIAL', 'survivalGames', 'ALL', '逛三園完賽#場。', [
    [5, '走逛三園'],
    [25, '熟悉園路'],
    [100, '百回遊園'],
  ]),
  ...track('chests', 'GROWTH', 'dailyChests', 'ALL', '領取每日任務寶箱#次。', [
    [1, '開箱時刻'],
    [7, '七次收穫'],
    [30, '滿載而歸'],
  ]),
  ...track('weekly_done', 'GROWTH', 'weeklyMissionsCompleted', 'ALL', '完成每週任務#次。', [
    [1, '每週起步'],
    [5, '按表操課'],
    [50, '持之以恆'],
  ]),
  ...track('days_played', 'GROWTH', 'activeDays', 'ALL', '累計活躍#天。', [
    [3, '再度回訪'],
    [14, '日積月累'],
    [60, '長期投入'],
  ]),
  ...track('wardrobe', 'COLLECTION', 'ownedCosmetics', 'ALL', '擁有#件非預設造型物品。', [
    [3, '衣櫃起步'],
    [10, '搭配達人'],
    [30, '收藏成列'],
  ]),
];

/** Milestone families: ordered thresholds on one metric; each tier is reached once. Rewards pending approval. */
export interface MilestoneFamily {
  id: string;
  version: number;
  title: string;
  metric: Metric;
  scope: StatScope;
  tiers: readonly number[];
  reward: null;
}

export const MILESTONES: readonly MilestoneFamily[] = [
  {
    id: 'answered',
    version: 1,
    title: '作答題數',
    metric: 'questions',
    scope: 'ALL',
    tiers: [100, 500, 1000, 5000, 10000],
    reward: null,
  },
  {
    id: 'right',
    version: 1,
    title: '答對題數',
    metric: 'correct',
    scope: 'ALL',
    tiers: [50, 250, 1000, 5000],
    reward: null,
  },
  {
    id: 'exams',
    version: 1,
    title: '完成場次',
    metric: 'games',
    scope: 'ALL',
    tiers: [10, 50, 200, 1000],
    reward: null,
  },
  { id: 'ranked', version: 1, title: '排位場次', metric: 'games', scope: 'RANKED', tiers: [10, 50, 200], reward: null },
];

export const milestoneAwardId = (familyId: string, tierIndex: number) => `ms:${familyId}:${tierIndex + 1}`;

export const AchievementDefZ = z.strictObject({
  id: z.string().regex(/^[a-z0-9_]{1,48}$/),
  version: z.number().int().positive(),
  category: z.enum(ACHIEVEMENT_CATEGORIES),
  rarity: z.enum(['common', 'rare', 'epic', 'legendary']),
  title: z.string().min(1).max(20),
  description: z.string().min(1).max(80),
  iconAssetId: z.string().max(64),
  hidden: z.boolean(),
  condition: z.strictObject({
    metric: z.enum(METRICS),
    scope: z.custom<StatScope>(
      (v) => typeof v === 'string' && /^(ALL|CLASSIC|TOPIC|RANKED|ROOM)(:(MULTIPLE_CHOICE|TEXT_ENTRY))?$/.test(v),
      'unknown scope',
    ),
    target: z.number().int().positive().max(10_000_000),
  }),
  reward: RewardSpecZ.nullable(),
  sort: z.number().int().optional(),
});

/** Most achievements one catalog may carry (the API evaluates all of them at every settlement). */
export const MAX_ACHIEVEMENTS = 200;

/**
 * Static checks of a catalog (the built-in one in a unit test and at API start; a published one when a release is
 * ingested): unique ids, whitelisted metrics and scopes, positive targets, bounded rewards, the built-in ids kept with
 * their meaning, and legendary items given only by achievements. `itemIds`, when given, is the set of item ids of the
 * release, and every reward item must be one of them.
 */
export function catalogProblems(
  defs: readonly AchievementDef[],
  opts: { itemIds?: ReadonlySet<string> } = {},
): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  if (defs.length > MAX_ACHIEVEMENTS) out.push(`at most ${MAX_ACHIEVEMENTS} achievements`);
  for (const d of defs) {
    const parsed = AchievementDefZ.safeParse(d);
    if (!parsed.success)
      out.push(`${d.id}: ${parsed.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; ')}`);
    if (ids.has(d.id)) out.push(`duplicate achievement id ${d.id}`);
    ids.add(d.id);
    if (!METRICS.includes(d.condition.metric)) out.push(`${d.id}: unknown metric`);
    if (SCOPE_ALL_ONLY.includes(d.condition.metric) && d.condition.scope !== 'ALL')
      out.push(`${d.id}: ${d.condition.metric} exists only in scope ALL`);
    if (!(d.condition.target > 0)) out.push(`${d.id}: target must be positive`);
    if (d.reward && isEmptyReward(d.reward)) out.push(`${d.id}: an empty reward must be null`);
    for (const item of d.reward?.items ?? [])
      if (opts.itemIds && !opts.itemIds.has(item)) out.push(`${d.id}: reward item ${item} is not in the release`);
  }
  for (const was of ACHIEVEMENTS) {
    const id = was.id;
    const d = defs.find((x) => x.id === id);
    if (d && d.version < was.version) out.push(id + ': outdated achievement version');
    if (!d) out.push(`${id}: a published achievement cannot be removed`);
    else if (
      d.condition.metric !== was.condition.metric ||
      d.condition.scope !== was.condition.scope ||
      d.condition.target !== was.condition.target
    )
      out.push(`${id}: a published achievement keeps its condition`);
  }
  return out;
}

/** Static checks used by a unit test and at API start: the built-in catalog and the milestone families. */
export function definitionProblems(): string[] {
  const out = catalogProblems(ACHIEVEMENTS);
  const ids = new Set(ACHIEVEMENTS.map((d) => d.id));
  for (const m of MILESTONES) {
    if (ids.has(`ms:${m.id}`)) out.push(`duplicate milestone id ${m.id}`);
    ids.add(`ms:${m.id}`);
    if (!m.tiers.every((t, i) => t > 0 && (i === 0 || t > m.tiers[i - 1]!))) out.push(`${m.id}: tiers must ascend`);
  }
  return out;
}
