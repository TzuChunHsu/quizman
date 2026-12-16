/**
 * Achievements and milestones (handoff D, NEW-PROF-03/04). Definitions are typed data with a version, evaluated by the
 * API against server-side statistics only. Conditions come from a fixed whitelist of metrics: no SQL, no scripts.
 *
 * Rewards: every definition has `reward: null`. Reward amounts and budgets need Owner approval (handoff §1, D03/D04);
 * until then unlocking records the achievement and grants nothing. See docs/ACHIEVEMENTS.md and docs/MILESTONES.md.
 */

/** Statistic scopes: everything, one mode, or one mode × answer mode. */
export const STAT_MODES = ['CLASSIC', 'TOPIC', 'RANKED', 'ROOM'] as const;
export type StatMode = (typeof STAT_MODES)[number];
export type StatScope = 'ALL' | StatMode | `${StatMode}:${'MULTIPLE_CHOICE' | 'TEXT_ENTRY'}`;

/** Whitelisted metrics. Each maps to one column or one bounded query in services/api/src/services/stats.ts. */
export const METRICS = [
  'games', // finished solo runs / completed PvP matches the player did not abandon
  'questions', // questions answered (timeouts and passes count; the run had to finish)
  'correct', // correct answers
  'wins', // PvP wins (ranked); rooms have ranks, not wins
  'bestScore', // highest classic score
  'bestLevels', // most classic levels cleared in one run
  'threeStarTiers', // topic × answer mode × difficulty tiers with 3 stars (scope ALL or TOPIC[:mode])
  'nineStarMasteries', // same topic and answer mode, three stars in each of the three difficulties
] as const;
export type Metric = (typeof METRICS)[number];

export const ACHIEVEMENT_CATEGORIES = [
  'NEWCOMER',
  'KNOWLEDGE',
  'CLASSIC',
  'TOPIC',
  'RANKED',
  'SOCIAL',
  'GROWTH',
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
  /** must stay null until the Owner approves an amount and budget */
  reward: null;
}

export const ACHIEVEMENTS_VERSION = 1;

const a = (
  id: string,
  category: AchievementCategory,
  rarity: Rarity,
  title: string,
  description: string,
  condition: Condition,
  hidden = false,
): AchievementDef => ({
  id,
  version: ACHIEVEMENTS_VERSION,
  category,
  rarity,
  title,
  description,
  iconAssetId: '',
  hidden,
  condition,
  reward: null,
});

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  a('first_exam', 'NEWCOMER', 'common', '第一次考試', '完成第一場單人考試。', {
    metric: 'games',
    scope: 'ALL',
    target: 1,
  }),
  a('first_ten_right', 'NEWCOMER', 'common', '漸入佳境', '累計答對 10 題。', {
    metric: 'correct',
    scope: 'ALL',
    target: 10,
  }),
  a('right_100', 'KNOWLEDGE', 'common', '百題通', '累計答對 100 題。', {
    metric: 'correct',
    scope: 'ALL',
    target: 100,
  }),
  a('right_1000', 'KNOWLEDGE', 'rare', '千題達人', '累計答對 1,000 題。', {
    metric: 'correct',
    scope: 'ALL',
    target: 1000,
  }),
  a('typist_100', 'KNOWLEDGE', 'rare', '一字不差', '打字玩法累計答對 100 題。', {
    metric: 'correct',
    scope: 'TOPIC:TEXT_ENTRY',
    target: 100,
  }),
  a('classic_level_5', 'CLASSIC', 'common', '五關過關', '經典模式單局通過 5 關。', {
    metric: 'bestLevels',
    scope: 'CLASSIC',
    target: 5,
  }),
  a('classic_level_10', 'CLASSIC', 'rare', '十關不倒', '經典模式單局通過 10 關。', {
    metric: 'bestLevels',
    scope: 'CLASSIC',
    target: 10,
  }),
  a(
    'classic_level_20',
    'CLASSIC',
    'epic',
    '鐵人考生',
    '經典模式單局通過 20 關。',
    { metric: 'bestLevels', scope: 'CLASSIC', target: 20 },
    true,
  ),
  a('three_star_1', 'TOPIC', 'common', '三星全對', '任一主題難度拿到三星。', {
    metric: 'threeStarTiers',
    scope: 'TOPIC',
    target: 1,
  }),
  a('three_star_10', 'TOPIC', 'rare', '模範生', '累計 10 個主題難度拿到三星。', {
    metric: 'threeStarTiers',
    scope: 'TOPIC',
    target: 10,
  }),
  a('topic_mastery_1', 'TOPIC', 'rare', '九星精通', '在同一主題的同一答題模式中，三個難度都獲得三星。', {
    metric: 'nineStarMasteries',
    scope: 'TOPIC',
    target: 1,
  }),
  a('ranked_first_win', 'RANKED', 'common', '初嚐勝利', '贏得第一場排位賽。', {
    metric: 'wins',
    scope: 'RANKED',
    target: 1,
  }),
  a('ranked_wins_10', 'RANKED', 'rare', '排位常勝', '贏得 10 場排位賽。', {
    metric: 'wins',
    scope: 'RANKED',
    target: 10,
  }),
  a('room_first', 'SOCIAL', 'common', '同學會', '完成第一場好友房。', { metric: 'games', scope: 'ROOM', target: 1 }),
  a('room_10', 'SOCIAL', 'rare', '班上風雲人物', '完成 10 場好友房。', { metric: 'games', scope: 'ROOM', target: 10 }),
  a('questions_5000', 'GROWTH', 'epic', '學海無涯', '累計作答 5,000 題。', {
    metric: 'questions',
    scope: 'ALL',
    target: 5000,
  }),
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

/** Static checks used by a unit test and at API start: unique ids, whitelisted metrics, positive ascending tiers. */
export function definitionProblems(): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  for (const d of ACHIEVEMENTS) {
    if (ids.has(d.id)) out.push(`duplicate achievement id ${d.id}`);
    ids.add(d.id);
    if (!METRICS.includes(d.condition.metric)) out.push(`${d.id}: unknown metric`);
    if (!(d.condition.target > 0)) out.push(`${d.id}: target must be positive`);
    if (d.reward !== null) out.push(`${d.id}: rewards need Owner approval`);
  }
  for (const m of MILESTONES) {
    if (ids.has(`ms:${m.id}`)) out.push(`duplicate milestone id ${m.id}`);
    ids.add(`ms:${m.id}`);
    if (!m.tiers.every((t, i) => t > 0 && (i === 0 || t > m.tiers[i - 1]!))) out.push(`${m.id}: tiers must ascend`);
  }
  return out;
}
