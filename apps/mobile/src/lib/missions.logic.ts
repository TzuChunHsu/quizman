/**
 * Daily and weekly missions (operations-ready §3). Pure; unit-tested in missions.test.ts. The server deals the boards,
 * counts progress and pays rewards; the app only shows them and sends claims with an idempotency key.
 */
import type { RewardView } from './record.logic';

export interface MissionView {
  missionId: string;
  title: string;
  description: string;
  metric: string;
  scope: string;
  target: number;
  progress: number;
  completed: boolean;
  claimed: boolean;
  claimable: boolean;
  reward: RewardView;
}

export interface BoardView {
  periodKey: string;
  endsAt: string;
  missions: MissionView[];
  chest: {
    reward: RewardView;
    designatedItem: string | null;
    unlocked: boolean;
    claimed: boolean;
    claimable: boolean;
  };
  /** 汪鑽 on this board go to linked accounts only (the player is a guest) */
  gemsLinkedOnly: boolean;
}

export type MissionsView =
  | { enabled: false }
  | { enabled: true; daily: BoardView | null; weekly: BoardView | null; previous: BoardView[]; claimable: number };

export const isWeekly = (periodKey: string) => periodKey.startsWith('W:');

/** "今日任務" / "本週任務", or the ended period's label for leftovers still claimable. */
export function boardTitle(b: BoardView, current: boolean): string {
  if (isWeekly(b.periodKey)) return current ? '本週任務' : '上週任務（還能領）';
  return current ? '今日任務' : '昨日任務（還能領）';
}

/** Time left in words: "還有 5 小時 12 分" / "還有 2 天 3 小時" / "即將重置". */
export function endsInText(endsAt: string, now: number): string {
  const ms = Date.parse(endsAt) - now;
  if (!Number.isFinite(ms) || ms <= 60_000) return '即將重置';
  const totalMin = Math.floor(ms / 60_000);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return `還有 ${d} 天 ${h} 小時`;
  if (h > 0) return `還有 ${h} 小時 ${m} 分`;
  return `還有 ${m} 分`;
}

export function missionFraction(m: Pick<MissionView, 'progress' | 'target'>): number {
  return Math.min(1, Math.max(0, m.progress / Math.max(1, m.target)));
}

export function missionState(m: MissionView): string {
  if (m.claimed) return '已領取';
  if (m.claimable) return '可領取';
  return `${m.progress.toLocaleString('zh-TW')} / ${m.target.toLocaleString('zh-TW')}`;
}

/** Where a mission is played. */
export function missionRoute(m: Pick<MissionView, 'metric' | 'scope'>): string {
  if (m.metric === 'survivalGames') return '/room?game=SURVIVAL';
  if (m.metric === 'roomGames' || m.scope === 'ROOM') return '/room';
  if (m.metric === 'rankedWins' || m.metric === 'streakBreaks' || m.scope === 'RANKED') return '/ranked';
  if (m.metric === 'topicStars' || m.scope === 'TOPIC') return '/topics';
  if (m.metric === 'rewardedAds') return '/shop';
  return '/classic';
}

/** Missions first by "can claim now", then unfinished, then claimed, keeping the server order inside each. */
export function sortMissions(list: MissionView[]): MissionView[] {
  const rank = (m: MissionView) => (m.claimable ? 0 : m.claimed ? 2 : 1);
  return list
    .map((m, i) => ({ m, i }))
    .sort((a, b) => rank(a.m) - rank(b.m) || a.i - b.i)
    .map((x) => x.m);
}

export function completedCount(b: BoardView): number {
  return b.missions.filter((m) => m.completed).length;
}

/** The red dot on the home entry: rewards waiting, or nothing. */
export function missionsBadge(v: MissionsView | undefined): string | null {
  if (!v || !v.enabled || v.claimable <= 0) return null;
  return v.claimable > 9 ? '9+' : String(v.claimable);
}

/** The home tile's line: progress of today's board, or a short call to open it. */
export function homeLine(v: MissionsView | undefined): string {
  if (!v || !v.enabled) return '';
  if (v.claimable > 0) return `${v.claimable} 份獎勵可以領`;
  if (!v.daily) return '今日任務';
  const done = completedCount(v.daily);
  const total = v.daily.missions.length;
  return done >= total ? '今日任務全部完成' : `今日任務 ${done}/${total}`;
}
