/**
 * QuizMan V1 brand UI art (Owner art Drive, 2026-12-19: folders 12_brand_corgi_ui, 13_rank_badge, 14_quest_wallet_ui,
 * 15_achievement_badge). System art that every player sees, so it ships in the binary and needs no download. Listed
 * in assets/BUNDLED_MANIFEST.json like every bundled file. All files are WebP with a transparent background.
 */

export type CorgiPose =
  | 'classicReady'
  | 'classicExhausted'
  | 'resultDefeat'
  | 'resultDraw'
  | 'thinking'
  | 'empty'
  | 'error'
  | 'tutorialWelcome'
  | 'tutorialPointing'
  | 'forceUpdate'
  | 'peek';

/** Full-body corgi poses, 384×384 (the notice-board peek keeps its own size). */
export const CORGI_POSE: Record<CorgiPose, number> = {
  classicReady: require('../../assets/ui/corgi/classic-ready.webp'),
  classicExhausted: require('../../assets/ui/corgi/classic-exhausted.webp'),
  resultDefeat: require('../../assets/ui/corgi/result-defeat.webp'),
  resultDraw: require('../../assets/ui/corgi/result-draw.webp'),
  thinking: require('../../assets/ui/corgi/state-thinking.webp'),
  empty: require('../../assets/ui/corgi/state-empty.webp'),
  error: require('../../assets/ui/corgi/state-error.webp'),
  tutorialWelcome: require('../../assets/ui/corgi/tutorial-welcome.webp'),
  tutorialPointing: require('../../assets/ui/corgi/tutorial-pointing.webp'),
  forceUpdate: require('../../assets/ui/corgi/force-update.webp'),
  peek: require('../../assets/ui/corgi/peek.webp'),
};

/** The little corgi that runs along progress bars, 96×96. */
export const CORGI_PROGRESS_RUN = require('../../assets/ui/corgi/progress-run.webp') as number;

/** Round default avatar for a player with no avatar equipped, 512×512. */
export const AVATAR_DEFAULT = require('../../assets/ui/avatar-default.webp') as number;

/** 極限攻防 coin toss faces, 512×512. */
export const CORGI_COIN = {
  heads: require('../../assets/ui/coin-heads.webp') as number,
  tails: require('../../assets/ui/coin-tails.webp') as number,
};

export const RANK_TIERS = [
  'BRONZE',
  'SILVER',
  'GOLD',
  'PLATINUM',
  'DIAMOND',
  'MASTER',
  'GRANDMASTER',
  'LEGEND',
] as const;
export type RankTier = (typeof RANK_TIERS)[number];

/** Rank badges in two sizes: 256 for large displays, 64 for rows and chips. */
export const RANK_BADGE: Record<RankTier, { large: number; small: number }> = {
  BRONZE: {
    large: require('../../assets/ui/rank/bronze-256.webp'),
    small: require('../../assets/ui/rank/bronze-64.webp'),
  },
  SILVER: {
    large: require('../../assets/ui/rank/silver-256.webp'),
    small: require('../../assets/ui/rank/silver-64.webp'),
  },
  GOLD: { large: require('../../assets/ui/rank/gold-256.webp'), small: require('../../assets/ui/rank/gold-64.webp') },
  PLATINUM: {
    large: require('../../assets/ui/rank/platinum-256.webp'),
    small: require('../../assets/ui/rank/platinum-64.webp'),
  },
  DIAMOND: {
    large: require('../../assets/ui/rank/diamond-256.webp'),
    small: require('../../assets/ui/rank/diamond-64.webp'),
  },
  MASTER: {
    large: require('../../assets/ui/rank/master-256.webp'),
    small: require('../../assets/ui/rank/master-64.webp'),
  },
  GRANDMASTER: {
    large: require('../../assets/ui/rank/grandmaster-256.webp'),
    small: require('../../assets/ui/rank/grandmaster-64.webp'),
  },
  LEGEND: {
    large: require('../../assets/ui/rank/legend-256.webp'),
    small: require('../../assets/ui/rank/legend-64.webp'),
  },
};

/** Badge art for a tier code from the server, or null for an unknown one. */
export function rankBadge(tier: string | null | undefined, size: number): number | null {
  if (!tier || !Object.hasOwn(RANK_BADGE, tier)) return null;
  const b = RANK_BADGE[tier as RankTier];
  return size <= 64 ? b.small : b.large;
}

export type ChestState = 'locked' | 'ready' | 'opened';

/** Mission chests, 256×256: daily and weekly, each locked, ready to open and opened. */
export const CHEST_ART: Record<'daily' | 'weekly', Record<ChestState, number>> = {
  daily: {
    locked: require('../../assets/ui/quest/chest-daily-locked.webp'),
    ready: require('../../assets/ui/quest/chest-daily-ready.webp'),
    opened: require('../../assets/ui/quest/chest-daily-opened.webp'),
  },
  weekly: {
    locked: require('../../assets/ui/quest/chest-weekly-locked.webp'),
    ready: require('../../assets/ui/quest/chest-weekly-ready.webp'),
    opened: require('../../assets/ui/quest/chest-weekly-opened.webp'),
  },
};

/** Wallet currency icons: 128 for large displays, 48 for counters. */
export const WALLET_ICON = {
  coins: {
    large: require('../../assets/ui/wallet/coin-128.webp') as number,
    small: require('../../assets/ui/wallet/coin-48.webp') as number,
  },
  gems: {
    large: require('../../assets/ui/wallet/gem-128.webp') as number,
    small: require('../../assets/ui/wallet/gem-48.webp') as number,
  },
};

/** One badge per achievement category, 256×256. */
export const ACHIEVEMENT_BADGE: Record<string, number> = {
  NEWCOMER: require('../../assets/ui/achievement/newcomer.webp'),
  KNOWLEDGE: require('../../assets/ui/achievement/knowledge.webp'),
  CLASSIC: require('../../assets/ui/achievement/classic.webp'),
  TOPIC: require('../../assets/ui/achievement/topic.webp'),
  RANKED: require('../../assets/ui/achievement/ranked.webp'),
  SOCIAL: require('../../assets/ui/achievement/social.webp'),
  GROWTH: require('../../assets/ui/achievement/growth.webp'),
  COLLECTION: require('../../assets/ui/achievement/collection.webp'),
};

/**
 * The same badges in grayscale for locked achievements, made from the colour files when they are bundled
 * (tools/art/ui_v1.py), because the style filter is not drawn on every platform.
 */
export const ACHIEVEMENT_BADGE_LOCKED: Record<string, number> = {
  NEWCOMER: require('../../assets/ui/achievement/newcomer-locked.webp'),
  KNOWLEDGE: require('../../assets/ui/achievement/knowledge-locked.webp'),
  CLASSIC: require('../../assets/ui/achievement/classic-locked.webp'),
  TOPIC: require('../../assets/ui/achievement/topic-locked.webp'),
  RANKED: require('../../assets/ui/achievement/ranked-locked.webp'),
  SOCIAL: require('../../assets/ui/achievement/social-locked.webp'),
  GROWTH: require('../../assets/ui/achievement/growth-locked.webp'),
  COLLECTION: require('../../assets/ui/achievement/collection-locked.webp'),
};

/** Chest state from a mission board's chest flags. */
export function chestState(chest: { claimed: boolean; unlocked: boolean }): ChestState {
  return chest.claimed ? 'opened' : chest.unlocked ? 'ready' : 'locked';
}

/** A burst of light: behind a promoted badge, and at the knot of the rope. */
export const RANK_UP_BURST = require('../../assets/r5/rank-up-burst.webp') as number;
export const RANK_STEP: Record<1 | 2 | 3, number> = {
  1: require('../../assets/r5/rank-step-1.webp'),
  2: require('../../assets/r5/rank-step-2.webp'),
  3: require('../../assets/r5/rank-step-3.webp'),
};
