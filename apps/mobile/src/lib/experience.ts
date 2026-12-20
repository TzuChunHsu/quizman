/**
 * V7 player experience on the client (docs/V7_TRACEABILITY.md §7, §10–§16). Pure: screens pass in what
 * `GET /v1/liveops` (`.experience`), `/v1/me/wardrobe`, `/v1/me/achievements` and `/v1/me/ranked` returned.
 * The server owns every price, grant and rating; nothing here sends an amount or decides a reward.
 */
import type { Shop } from './shop-catalog-query';
import type { CosmeticArt } from './cosmetics.logic';

export type FeedbackIntensity = 'OFF' | 'SUBTLE' | 'STANDARD';
export type ShareField =
  | 'nickname'
  | 'avatar'
  | 'frame'
  | 'nameplate'
  | 'title'
  | 'level'
  | 'rank'
  | 'achievements'
  | 'collection';

export interface ExperienceSettings {
  today: string | null;
  wardrobe: { enabled: boolean; slots: string[]; presetLimit: number };
  feedback: { intensity: FeedbackIntensity; durationMs: number; sound: boolean };
  achievements: { nearCompletionLimit: number; nearMinPct: number; milestoneIds: string[] };
  rankedProgress: boolean;
  shareCard: { fields: ShareField[]; templates: string[] } | null;
  supplyPopup: { maxPerDay: number; deferToAnnouncements: boolean } | null;
}

/** What an older API (or a missing block) means: everything new stays off and nothing breaks. */
export const EXPERIENCE_OFF: ExperienceSettings = {
  today: null,
  wardrobe: { enabled: false, slots: [], presetLimit: 0 },
  feedback: { intensity: 'OFF', durationMs: 500, sound: false },
  achievements: { nearCompletionLimit: 0, nearMinPct: 60, milestoneIds: [] },
  rankedProgress: false,
  shareCard: null,
  supplyPopup: null,
};

const clamp = (n: unknown, lo: number, hi: number, d: number) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d;
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Read the `.experience` block of the live-ops status defensively. */
export function parseExperience(raw: unknown): ExperienceSettings {
  if (!raw || typeof raw !== 'object') return EXPERIENCE_OFF;
  const x = raw as Record<string, Record<string, unknown> | null | undefined | boolean | string>;
  const w = (x.wardrobe ?? {}) as Record<string, unknown>;
  const f = (x.feedback ?? {}) as Record<string, unknown>;
  const a = (x.achievements ?? {}) as Record<string, unknown>;
  const s = x.shareCard as Record<string, unknown> | null | undefined;
  const p = x.supplyPopup as Record<string, unknown> | null | undefined;
  const intensity = f.intensity === 'SUBTLE' || f.intensity === 'STANDARD' ? f.intensity : 'OFF';
  return {
    today: typeof x.today === 'string' ? x.today : null,
    wardrobe: { enabled: w.enabled === true, slots: strings(w.slots), presetLimit: clamp(w.presetLimit, 0, 10, 0) },
    feedback: { intensity, durationMs: clamp(f.durationMs, 350, 650, 500), sound: f.sound === true },
    achievements: {
      nearCompletionLimit: clamp(a.nearCompletionLimit, 0, 5, 0),
      nearMinPct: clamp(a.nearMinPct, 10, 99, 60),
      milestoneIds: strings(a.milestoneIds),
    },
    rankedProgress: x.rankedProgress === true,
    shareCard: s ? { fields: strings(s.fields) as ShareField[], templates: strings(s.templates) } : null,
    supplyPopup: p
      ? { maxPerDay: clamp(p.maxPerDay, 0, 3, 0), deferToAnnouncements: p.deferToAnnouncements !== false }
      : null,
  };
}

// ------------------------------------------------------------------ achievements near completion (§14)

export interface AchievementView {
  id: string;
  title: string;
  hidden: boolean;
  state: 'UNLOCKED' | 'IN_PROGRESS' | 'LOCKED';
  progress: { value: number; target: number } | null;
}

/**
 * Up to `limit` achievements the player is closest to. Secret ones (no progress shown), finished ones and ones with
 * no progress at all are never offered, so the list cannot spoil a hidden achievement or nag about a fresh one.
 */
export function nearCompletion(list: readonly AchievementView[], s: ExperienceSettings['achievements']) {
  return list
    .filter(
      (a) => !a.hidden && a.state === 'IN_PROGRESS' && a.progress && a.progress.value > 0 && a.progress.target > 0,
    )
    .map((a) => ({ ...a, pct: Math.floor((a.progress!.value / a.progress!.target) * 100) }))
    .filter((a) => a.pct >= s.nearMinPct && a.pct < 100)
    .sort((a, b) => b.pct - a.pct || a.id.localeCompare(b.id))
    .slice(0, s.nearCompletionLimit);
}

export const remainingText = (a: { progress: { value: number; target: number } | null }) =>
  a.progress ? `再 ${Math.max(0, a.progress.target - a.progress.value)} 次就完成` : '';

// ------------------------------------------------------------------ ranked progression (§15)

export interface RankedProgress {
  tier: string;
  nextTier: string | null;
  pointsToNext: number | null;
  progressPct: number;
}

const TIER_NAME: Record<string, string> = {
  BRONZE: '銅',
  SILVER: '銀',
  GOLD: '金',
  PLATINUM: '白金',
  DIAMOND: '鑽石',
  MASTER: '大師',
  GRANDMASTER: '宗師',
  LEGEND: '傳奇',
};

export const tierName = (t: string | null | undefined) => (t && Object.hasOwn(TIER_NAME, t) ? TIER_NAME[t]! : '');

/** "金牌，再 42 分升白金" or "已在最高段位". */
export function rankProgressText(p: RankedProgress | null | undefined): string {
  if (!p) return '';
  if (!p.nextTier || p.pointsToNext === null) return `${tierName(p.tier)}段位，已在最高段位`;
  return `${tierName(p.tier)}段位，再 ${p.pointsToNext} 分升${tierName(p.nextTier)}`;
}

/** Settlement highlights: what changed in one ranked result, best news first, at most three lines. */
export function settlementHighlights(before: RankedProgress | null, after: RankedProgress | null, streak: number) {
  const out: string[] = [];
  if (before && after && before.tier !== after.tier) {
    const order = Object.keys(TIER_NAME);
    out.push(
      order.indexOf(after.tier) > order.indexOf(before.tier)
        ? `升上${tierName(after.tier)}段位！`
        : `回到${tierName(after.tier)}段位`,
    );
  }
  if (streak >= 3) out.push(`${streak} 連勝中`);
  if (after?.nextTier && after.pointsToNext !== null && after.pointsToNext <= 30)
    out.push(`離${tierName(after.nextTier)}只差 ${after.pointsToNext} 分`);
  return out.slice(0, 3);
}

// ------------------------------------------------------------------ daily supply popup (§7)

export interface SupplyPopupInput {
  settings: ExperienceSettings;
  supply: { claimedToday: boolean; nextDay: number | null } | null | undefined;
  /** how many times it was shown on `settings.today` (kept on the phone, keyed by the server's day) */
  shownToday: number;
  /** a blocking announcement is open or about to open */
  announcementOpen: boolean;
  isGuest: boolean;
}

/**
 * Show the stamp card on launch only when today's stamp can really be claimed. The day comes from the server, so
 * moving the phone clock cannot add a popup or a claim; the claim itself is checked on the server either way.
 */
export function shouldShowSupplyPopup(i: SupplyPopupInput): boolean {
  const p = i.settings.supplyPopup;
  if (!p || p.maxPerDay < 1 || !i.settings.today) return false;
  if (!i.supply || i.supply.claimedToday || i.supply.nextDay === null) return false;
  if (i.isGuest) return false; // guests cannot claim; the bind reminder already covers them
  return !i.announcementOpen && i.shownToday === 0;
}

/** Storage key for the popup count; scoped per player so switching accounts never shares it. */
export const supplyPopupKey = (userId: string, day: string) => `quizman:supply-popup:${userId}:${day}`;

// ------------------------------------------------------------------ HUD resource feedback (§13)

export interface GainEvent {
  /** the ledger transaction or grant id the server returned; the dedupe key */
  txId: string;
  userId: string;
  kind: 'coins' | 'gems' | 'credits' | 'xp';
  amount: number;
}

/**
 * Accept a gain once. A refetch, an app resume or another account never brings an event here, and the same txId is
 * refused the second time, so nothing replays.
 */
export function acceptGain(seen: ReadonlySet<string>, currentUser: string | undefined, e: GainEvent): boolean {
  if (!currentUser || e.userId !== currentUser || e.amount <= 0) return false;
  return !seen.has(`${e.userId}:${e.txId}`);
}

export const gainKey = (e: GainEvent) => `${e.userId}:${e.txId}`;

/** How long the "+N" stays and whether it moves at all. */
export function feedbackMotion(s: ExperienceSettings['feedback'], reduceMotion: boolean) {
  if (s.intensity === 'OFF') return { show: false, animate: false, durationMs: 0 };
  return {
    show: true,
    animate: !reduceMotion && s.intensity === 'STANDARD',
    durationMs: Math.min(650, Math.max(350, s.durationMs)),
  };
}

// ------------------------------------------------------------------ wardrobe and try-on (§10–§12)

export interface WardrobeItem {
  itemId: string;
  type: string;
  name: string;
  rarity: string;
  assetId: string;
  owned: boolean;
  isDefault: boolean;
  price: number | null;
  currency: 'coins' | 'gems' | null;
  /** list pictures (ASSET-09) */
  art?: CosmeticArt;
}

export interface Wardrobe {
  slots: string[];
  items: WardrobeItem[];
  equipped: Record<string, string>;
  /** equipped pictures with render parameters, by slot (ASSET-09) */
  equippedArt?: Record<string, CosmeticArt>;
  cdn?: string;
  collection: {
    byType: { type: string; owned: number; total: number }[];
    sets: { setId: string; name: string; owned: number; total: number }[];
  };
  presets: { presetNo: number; name: string; items: Record<string, string> }[];
  presetLimit: number;
}

/** The items of one slot: equipped first, then owned, then the ones still in the shop. */
export function slotItems(w: Wardrobe, slot: string): WardrobeItem[] {
  const rank = (i: WardrobeItem) => (w.equipped[slot] === i.itemId ? 0 : i.owned ? 1 : 2);
  return w.items.filter((i) => i.type === slot).sort((a, b) => rank(a) - rank(b));
}

/**
 * The look being tried on: what is equipped, with the tried items laid over it. Trying on never calls the server, so
 * it cannot change what other players see until the player taps 套用.
 */
export function tryOnOutfit(equipped: Record<string, string>, trying: Record<string, string | null>) {
  const out: Record<string, string | null> = { ...equipped };
  for (const [slot, id] of Object.entries(trying)) out[slot] = id;
  return out;
}

/** Only the slots that differ from what is equipped, and only items the player owns (or gets free). */
export function outfitChanges(w: Wardrobe, trying: Record<string, string | null>) {
  const usable = new Set(w.items.filter((i) => i.owned).map((i) => i.itemId));
  const out: Record<string, string | null> = {};
  for (const [slot, id] of Object.entries(trying)) {
    if ((w.equipped[slot] ?? null) === id) continue;
    if (id !== null && !usable.has(id)) continue;
    out[slot] = id;
  }
  return out;
}

/** Tried items that still have to be bought before the look can be worn. */
export const unownedTried = (w: Wardrobe, trying: Record<string, string | null>) =>
  Object.values(trying)
    .filter((id): id is string => !!id)
    .map((id) => w.items.find((i) => i.itemId === id))
    .filter((i): i is WardrobeItem => !!i && !i.owned);

export const collectionText = (c: { owned: number; total: number }) => `${c.owned} / ${c.total}`;

// ------------------------------------------------------------------ share card (§16)

export interface ShareProfile {
  nickname: string;
  level: number;
  title?: string | null;
  rank?: string | null;
  achievements?: number;
  collection?: { owned: number; total: number } | null;
}

/**
 * The text that goes with the on-device share image. Only public fields the server allows and the player picked;
 * no id, e-mail, balance, purchase or friend list can ever be added here.
 */
export function shareText(s: ExperienceSettings['shareCard'], p: ShareProfile, picked: readonly ShareField[]) {
  if (!s) return '';
  const on = (f: ShareField) => s.fields.includes(f) && picked.includes(f);
  const lines = [`${on('nickname') ? p.nickname : '我'} 在 考考你`];
  if (on('title') && p.title) lines.push(`稱號：${p.title}`);
  if (on('level')) lines.push(`等級 ${p.level}`);
  if (on('rank') && p.rank) lines.push(`排位：${p.rank}`);
  if (on('achievements') && p.achievements !== undefined) lines.push(`已解鎖 ${p.achievements} 個成就`);
  if (on('collection') && p.collection) lines.push(`收藏 ${collectionText(p.collection)}`);
  lines.push('一起來挑戰！');
  return lines.join('\n');
}

// ------------------------------------------------------------------ rotating shop (§8)

export interface Rotation {
  enabled: boolean;
  day?: string;
  featured?: string[];
  weekly?: string[];
  daily?: string[];
  /** Complete catalog cards for the selected IDs; optional while talking to older servers. */
  items?: Shop['items'];
  showAll?: boolean;
  dailyEndsAt?: string;
  weeklyEndsAt?: string;
  /** list pictures for the featured items, by item id (ASSET-09) */
  art?: Record<string, CosmeticArt>;
  /** operations-ready §6: today's real discounts, recomputed at quote and purchase */
  discounts?: Record<string, { pct: number; price: number; originalPrice: number; currency: string }>;
  /** shelved items the player already owns (已擁有, never sold again) */
  owned?: string[];
  cdn?: string;
  prefetchNextPage?: boolean;
}

/** Turn the rotation ids into shelves of catalog items; ids the catalog page does not have are left out. */
export function rotationShelves<T extends { itemId: string }>(r: Rotation | undefined, items: readonly T[]) {
  if (!r?.enabled) return [];
  const pick = (ids: string[] | undefined) =>
    (ids ?? []).map((id) => items.find((i) => i.itemId === id)).filter((i): i is T => !!i);
  return [
    { key: 'featured', title: '本週精選', items: pick(r.featured), endsAt: r.weeklyEndsAt ?? null },
    { key: 'weekly', title: '每週上架', items: pick(r.weekly), endsAt: r.weeklyEndsAt ?? null },
    { key: 'daily', title: '今日上架', items: pick(r.daily), endsAt: r.dailyEndsAt ?? null },
  ].filter((s) => s.items.length > 0);
}

/** "還有 5 小時" from the real period end; nothing when it is unknown or past. */
export function endsInText(endsAt: string | null, now: number): string {
  if (!endsAt) return '';
  const ms = Date.parse(endsAt) - now;
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const h = Math.floor(ms / 3_600_000);
  if (h >= 24) return `還有 ${Math.floor(h / 24)} 天`;
  if (h >= 1) return `還有 ${h} 小時`;
  return `還有 ${Math.max(1, Math.floor(ms / 60_000))} 分鐘`;
}
