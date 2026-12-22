/** Formatting for the profile record (server stats and achievements). Pure, unit-tested in record.test.ts. */

export interface StatScopeView {
  scope: string;
  games: number;
  questions: number;
  correct: number;
  accuracyPct: number | null;
  playMinutes: number;
  bestScore: number | null;
  bestLevels: number | null;
  bestStreak: number | null;
  wins?: number;
  losses?: number;
  draws?: number;
  winRatePct?: number | null;
}
export interface CollectionView {
  owned: number;
  total: number;
  byType: { type: string; owned: number; total: number }[];
}
export interface StatsView {
  scopes: StatScopeView[];
  threeStarTiers: number;
  /** absent from servers older than NEW-PROF-01 collection progress */
  collection?: CollectionView;
}
export interface AchievementView {
  id: string;
  category: string;
  rarity: 'common' | 'rare' | 'epic' | 'legendary';
  hidden: boolean;
  title: string;
  description: string;
  state: 'UNLOCKED' | 'IN_PROGRESS' | 'LOCKED';
  progress: { value: number; target: number } | null;
  unlockedAt: string | null;
  /** operations-ready §1; absent from older servers */
  reward?: RewardView | null;
  claimedAt?: string | null;
  claimable?: boolean;
  iconAssetId?: string;
}
/** What a reward definition carries (achievements, missions, chests). Item ids are catalog cosmetics. */
export interface RewardView {
  coins?: number;
  credits?: number;
  gems?: number;
  items?: string[];
}
export interface MilestoneView {
  id: string;
  title: string;
  value: number;
  tiersReached: number;
  tiers: number[];
  next: { tier: number; target: number; remaining: number } | null;
}
export interface AwardsView {
  achievements: AchievementView[];
  /** NEW-PROF-06; absent from older servers */
  showcase?: string[];
  showcaseSlots?: number;
  unlockedCount: number;
  /** operations-ready §1; absent from older servers */
  achievementRewardsEnabled?: boolean;
  claimableCount?: number;
  rewardItems?: Record<string, { name: string; type: string }>;
  total: number;
  milestones: MilestoneView[];
}

const MODE_LABEL: Record<string, string> = {
  ALL: '全部',
  CLASSIC: '經典模式',
  TOPIC: '主題挑戰',
  RANKED: '排位賽',
  ROOM: '好友房',
};

/** "TOPIC:TEXT_ENTRY" → "主題挑戰・打字"; answer-mode labels come from remote display config. */
export function scopeLabel(scope: string, answerModeLabels: Record<string, string>): string {
  const [mode, answer] = scope.split(':');
  const base = MODE_LABEL[mode ?? ''] ?? mode ?? scope;
  return answer ? `${base}・${answerModeLabels[answer] ?? answer}` : base;
}

/** null means no denominator yet: show "尚無紀錄", never 0 %. */
export const pctText = (v: number | null | undefined) => (v === null || v === undefined ? '尚無紀錄' : `${v}%`);

/** Top-level scopes in a fixed order; per-answer-mode rows follow their mode. */
export function orderedScopes(scopes: StatScopeView[]): StatScopeView[] {
  const order = ['ALL', 'CLASSIC', 'TOPIC', 'RANKED', 'ROOM'];
  const rank = (s: string) => {
    const [mode, answer] = s.split(':');
    const i = order.indexOf(mode ?? '');
    return (i < 0 ? order.length : i) * 10 + (answer ? (answer === 'MULTIPLE_CHOICE' ? 1 : 2) : 0);
  };
  return [...scopes].sort((a, b) => rank(a.scope) - rank(b.scope));
}

export const RARITY_LABEL: Record<AchievementView['rarity'], string> = {
  common: '普通',
  rare: '稀有',
  epic: '史詩',
  legendary: '傳說',
};

/** Unlocked first (newest first), then in progress by completion, then locked. */
export function sortAchievements(list: AchievementView[]): AchievementView[] {
  const score = (a: AchievementView) =>
    a.state === 'UNLOCKED'
      ? 2
      : a.state === 'IN_PROGRESS'
        ? 1 + (a.progress ? a.progress.value / a.progress.target : 0) / 2
        : 0;
  return [...list].sort((a, b) => {
    const d = score(b) - score(a);
    if (d !== 0) return d;
    if (a.unlockedAt && b.unlockedAt) return b.unlockedAt.localeCompare(a.unlockedAt);
    return 0;
  });
}

export function milestoneText(m: MilestoneView): string {
  if (!m.next) return `${m.title}：已全部達成（${m.value.toLocaleString('zh-TW')}）`;
  return `${m.title}：${m.value.toLocaleString('zh-TW')} / ${m.next.target.toLocaleString('zh-TW')}（第 ${m.next.tier} 階）`;
}

const ITEM_TYPE_LABELS: Record<string, string> = {
  avatar: '頭像',
  frame: '邊框',
  nameplate: '名牌',
  profile_background: '個人背景',
  battle_background: '對戰背景',
  vs_banner: '對戰橫幅',
  answer_effect: '答題特效',
  victory_animation: '勝利動畫',
  tug_pet: '拔河動物',
  emote_pack: '表情',
  title: '稱號',
};

/** "收藏：3 / 12（頭像 1/4、邊框 2/5…）"; null when the server sent nothing or the shop has no cosmetics. */
export function collectionText(c: CollectionView | undefined): string | null {
  if (!c || c.total === 0) return null;
  const parts = c.byType.map((t) => `${ITEM_TYPE_LABELS[t.type] ?? t.type} ${t.owned}/${t.total}`);
  return `收藏：${c.owned} / ${c.total}（${parts.join('、')}）`;
}
