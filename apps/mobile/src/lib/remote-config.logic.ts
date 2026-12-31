/**
 * Display-only slice of the published config (`GET /v1/config`). Resource ids stay `play_credit / coins / gems`
 * everywhere; only the labels shown to players come from Directus (`resources.displayNames`, `ui.*`,
 * `presentation.*`). The bundled fallback equals the v1.5 defaults so the app never shows the retired names
 * (入場券 / 金幣 / 鑽石) even before the first config fetch.
 */
import { readScoring } from './battle-focus.logic';
import type { MatchRulesView } from './campus.logic';
import { FALLBACK_DECK, mergeDeck, type FeedbackDeck } from './feedback-copy.logic';
import { volumeFraction } from './settings.logic';
import {
  DEFAULT_LINK_REMINDER,
  DEFAULT_PROVIDER_BUTTONS,
  type LinkReminderSettings,
  type ProviderButtons,
} from './link-reminder.logic';

export type ResourceId = 'play_credit' | 'coins' | 'gems';
export type AnswerModeId = 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';

export interface DisplayConfig {
  resources: { displayNames: Record<ResourceId, string>; iconIds: Record<ResourceId, string> };
  ui: {
    examStamp: boolean;
    reportCard: boolean;
    stickerGridPerRow: number;
    answerModeLabels: Record<AnswerModeId, string>;
  };
  presentation: {
    soundAssetIds?: string[];
    audioDefault: boolean;
    hapticsDefault: boolean;
    feverTiers: [number, number];
  };
  scoring?: Partial<Record<AnswerModeId, MatchRulesView>>;
  rankedScoring?: Partial<Record<AnswerModeId, MatchRulesView>>;
  rivals?: Record<AnswerModeId, boolean> & { ranked: boolean };
  /** ranked opening hours per answer mode (Taipei time); the server still enforces them */
  rankedSchedule: Record<AnswerModeId, QueueSchedule>;
  /** friend-room choices the server accepts (room.* in the published config); the server re-validates on create */
  room: RoomOptions;
  /** play credits each mode costs to enter (credits.entryCost); the server charges from its own copy */
  entryCost: Record<'CLASSIC' | 'TOPIC' | 'ROOM' | 'RANKED', number>;
  /** reaction lines (copy.*), display only */
  copy: FeedbackDeck;
  /** 俱樂部月卡 perks for the store page (shop.clubPass); null when the pass is switched off */
  clubPass: { dailyGems: number; dailyCoins: number; sparksCapBonus: number } | null;
  /** flags.customRedeem: shows the 兌換碼 entry; the server checks the flag, keys and platform again */
  roomsEnabled: boolean;
  redeemEnabled: boolean;
  /** flags.customRedeemIos: the entry also shows on iOS */
  redeemIosEnabled: boolean;
  /** flags.friends / flags.referrals (ADR 0033): show the friends and 好友集結大作戰 entries; the server checks again */
  friendsEnabled: boolean;
  referralsEnabled: boolean;
  /** flags.accountCenter: the 帳號與登入 screen for signed-in players; Supabase Auth enforces every link and unlink */
  accountCenterEnabled: boolean;
  /** flags.quizDuel + quizDuel.*: 極限攻防 replaces typing ranked and adds a 1-on-1 friend room; display only */
  quizDuel: QuizDuelDisplay;
  /** config `auth`: sign-in buttons and the guest bind reminder (display only) */
  auth: { providers: ProviderButtons; linkReminder: LinkReminderSettings };
}

export interface QuizDuelDisplay {
  ranked: boolean;
  friendRooms: boolean;
  initialSeconds: number;
  wrongPenaltySeconds: number;
  skipPenaltySeconds: number;
  maxWrongPerQuestion: number;
  legs: number;
  deciderSeconds: number;
  /** ranked: each player picks the topic of one leg, a deciding leg gets a drawn topic */
  rankedTopicPick: boolean;
  topicPickSeconds: number;
}

export const FALLBACK_QUIZ_DUEL: QuizDuelDisplay = {
  ranked: false,
  friendRooms: false,
  initialSeconds: 60,
  wrongPenaltySeconds: 2,
  skipPenaltySeconds: 4,
  maxWrongPerQuestion: 3,
  legs: 2,
  deciderSeconds: 30,
  rankedTopicPick: false,
  topicPickSeconds: 20,
};

export interface RoomOptions {
  comboClimaxDefault?: boolean;
  finalBonusDefault?: boolean;
  maxPlayers: number;
  allowedQuestionCounts: (10 | 15 | 20 | 30)[];
  allowedTimesMs: Record<AnswerModeId, number[]>;
  defaultTimeMs: Record<AnswerModeId, number>;
}

export interface QueueSchedule {
  alwaysOpen: boolean;
  windows: { start: string; end: string }[];
}

export const FALLBACK_DISPLAY: DisplayConfig = {
  resources: {
    displayNames: { play_credit: '靈感', coins: '柯基幣', gems: '汪鑽' },
    iconIds: { play_credit: 'spark', coins: 'corgi-coin', gems: 'woof-gem' },
  },
  ui: {
    examStamp: true,
    reportCard: true,
    stickerGridPerRow: 10,
    answerModeLabels: { MULTIPLE_CHOICE: '選擇題', TEXT_ENTRY: '打字快答' },
  },
  presentation: { audioDefault: true, hapticsDefault: true, feverTiers: [3, 5] },
  rankedSchedule: {
    MULTIPLE_CHOICE: { alwaysOpen: true, windows: [] },
    TEXT_ENTRY: { alwaysOpen: false, windows: [{ start: '20:00', end: '23:00' }] },
  },
  room: {
    maxPlayers: 12,
    allowedQuestionCounts: [10, 15, 20, 30],
    allowedTimesMs: { MULTIPLE_CHOICE: [10_000, 15_000, 20_000, 30_000], TEXT_ENTRY: [20_000, 25_000, 30_000, 40_000] },
    defaultTimeMs: { MULTIPLE_CHOICE: 15_000, TEXT_ENTRY: 25_000 },
  },
  entryCost: { CLASSIC: 1, TOPIC: 1, ROOM: 0, RANKED: 0 },
  copy: FALLBACK_DECK,
  clubPass: { dailyGems: 30, dailyCoins: 100, sparksCapBonus: 5 },
  roomsEnabled: true,
  redeemEnabled: false,
  redeemIosEnabled: false,
  friendsEnabled: false,
  referralsEnabled: false,
  accountCenterEnabled: false,
  quizDuel: FALLBACK_QUIZ_DUEL,
  auth: { providers: DEFAULT_PROVIDER_BUTTONS, linkReminder: DEFAULT_LINK_REMINDER },
};

/** Icon id → glyph. Unknown ids fall back to the resource's default glyph (never an empty label). */
const GLYPHS: Record<string, string> = {
  spark: '✦',
  'corgi-coin': '🪙',
  'woof-gem': '💎',
};
const DEFAULT_GLYPH: Record<ResourceId, string> = { play_credit: '✦', coins: '🪙', gems: '💎' };

/** Merge a server payload over the fallback, keeping only well-formed values. */
export function mergeDisplayConfig(raw: unknown): DisplayConfig {
  const out = structuredClone(FALLBACK_DISPLAY);
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Partial<Record<keyof DisplayConfig, Record<string, unknown>>>;
  const str = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length <= 20 ? v : null);
  for (const id of ['play_credit', 'coins', 'gems'] as const) {
    const n = str((r.resources?.displayNames as Record<string, unknown> | undefined)?.[id]);
    if (n) out.resources.displayNames[id] = n;
    const i = str((r.resources?.iconIds as Record<string, unknown> | undefined)?.[id]);
    if (i) out.resources.iconIds[id] = i;
  }
  for (const m of ['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const) {
    const l = str((r.ui?.answerModeLabels as Record<string, unknown> | undefined)?.[m]);
    if (l) out.ui.answerModeLabels[m] = l;
  }
  if (typeof r.ui?.examStamp === 'boolean') out.ui.examStamp = r.ui.examStamp;
  if (typeof r.ui?.reportCard === 'boolean') out.ui.reportCard = r.ui.reportCard;
  const per = r.ui?.stickerGridPerRow;
  if (typeof per === 'number' && Number.isInteger(per) && per >= 5 && per <= 20) out.ui.stickerGridPerRow = per;
  const config = raw as { pvp?: Record<string, unknown>; ranked?: Record<string, unknown> };
  if (config.pvp) {
    out.scoring = { MULTIPLE_CHOICE: readScoring(config.pvp.mc), TEXT_ENTRY: readScoring(config.pvp.text) };
    out.rankedScoring = {
      MULTIPLE_CHOICE: readScoring(config.ranked?.mc) ?? out.scoring.MULTIPLE_CHOICE,
      TEXT_ENTRY: readScoring(config.ranked?.text) ?? out.scoring.TEXT_ENTRY,
    };
  }
  const ai = r.rivals;
  if (ai?.ranked === true)
    out.rivals = {
      MULTIPLE_CHOICE: ai.MULTIPLE_CHOICE === true,
      TEXT_ENTRY: ai.TEXT_ENTRY === true,
      ranked: true,
    };
  const sched = ((raw as { ranked?: { schedule?: Record<string, unknown> } }).ranked?.schedule ?? {}) as Record<
    string,
    unknown
  >;
  for (const m of ['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const) {
    const q = sched[m] as Partial<QueueSchedule> | undefined;
    const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (
      q &&
      typeof q.alwaysOpen === 'boolean' &&
      Array.isArray(q.windows) &&
      q.windows.every((w) => w && hhmm.test(String(w.start)) && hhmm.test(String(w.end)))
    )
      out.rankedSchedule[m] = {
        alwaysOpen: q.alwaysOpen,
        windows: q.windows.map((w) => ({ start: w.start, end: w.end })),
      };
  }
  if (typeof r.presentation?.audioDefault === 'boolean') out.presentation.audioDefault = r.presentation.audioDefault;
  if (typeof r.presentation?.hapticsDefault === 'boolean')
    out.presentation.hapticsDefault = r.presentation.hapticsDefault;
  const ids = r.presentation?.soundAssetIds;
  if (Array.isArray(ids) && ids.every((id) => typeof id === 'string' && /^[a-z0-9_-]+$/.test(id))) {
    // The original eight solfege IDs were a placeholder, never a playable allowlist.
    if (ids.join(',') !== 'do,re,mi,fa,sol,neutral,stamp,chalk') out.presentation.soundAssetIds = [...ids];
  }
  const ft = r.presentation?.feverTiers;
  if (Array.isArray(ft) && ft.length === 2 && ft.every((x) => typeof x === 'number'))
    out.presentation.feverTiers = [ft[0] as number, ft[1] as number];
  out.room = mergeRoom((raw as { room?: unknown }).room, out.room);
  out.copy = mergeDeck((raw as { copy?: unknown }).copy);
  const club = (raw as { clubPass?: unknown }).clubPass;
  if (club === null) out.clubPass = null;
  else if (club && typeof club === 'object') {
    const n = (v: unknown, max: number) =>
      typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max ? v : null;
    const k = club as Record<string, unknown>;
    const g = n(k.dailyGems, 100);
    const b = n(k.sparksCapBonus, 20);
    if (g !== null && b !== null)
      out.clubPass = {
        dailyGems: g,
        dailyCoins: n(k.dailyCoins, 1000) ?? 0,
        sparksCapBonus: b,
      };
  }
  const controls = raw as { flags?: { rooms?: unknown }; modeEnabled?: { ROOM?: unknown } };
  out.roomsEnabled = controls.flags?.rooms !== false && controls.modeEnabled?.ROOM !== false;
  out.redeemEnabled = (raw as { flags?: { customRedeem?: unknown } }).flags?.customRedeem === true;
  out.redeemIosEnabled = (raw as { flags?: { customRedeemIos?: unknown } }).flags?.customRedeemIos === true;
  const social = (raw as { flags?: { friends?: unknown; referrals?: unknown } }).flags;
  out.friendsEnabled = social?.friends === true;
  out.referralsEnabled = social?.referrals === true;
  out.accountCenterEnabled = (raw as { flags?: { accountCenter?: unknown } }).flags?.accountCenter === true;
  out.quizDuel = mergeQuizDuel(raw);
  out.auth = mergeAuth((raw as { auth?: unknown }).auth);
  const cost = (raw as { credits?: { entryCost?: Record<string, unknown> } }).credits?.entryCost;
  for (const m of ['CLASSIC', 'TOPIC', 'ROOM', 'RANKED'] as const) {
    const v = cost?.[m];
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 5) out.entryCost[m] = v;
  }
  return out;
}

/** 極限攻防 display values: shown only when the release turns the flag on; each number is range-checked. */
export function mergeQuizDuel(raw: unknown): QuizDuelDisplay {
  const out = { ...FALLBACK_QUIZ_DUEL };
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as { flags?: { quizDuel?: unknown }; quizDuel?: Record<string, unknown> };
  if (r.flags?.quizDuel !== true) return out;
  out.ranked = true;
  const q = r.quizDuel ?? {};
  out.friendRooms = q.friendRooms === true;
  const int = (v: unknown, lo: number, hi: number, d: number) =>
    typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : d;
  out.initialSeconds = int(q.initialSeconds, 10, 600, out.initialSeconds);
  out.wrongPenaltySeconds = int(q.wrongPenaltySeconds, 0, 30, out.wrongPenaltySeconds);
  out.skipPenaltySeconds = int(q.skipPenaltySeconds, 0, 60, out.skipPenaltySeconds);
  out.maxWrongPerQuestion = int(q.maxWrongPerQuestion, 1, 10, out.maxWrongPerQuestion);
  out.deciderSeconds = int(q.deciderSeconds, 10, 600, 30);
  out.legs = int(q.legs, 1, 3, out.legs);
  out.rankedTopicPick = q.rankedTopicPick === true;
  out.topicPickSeconds = int(q.topicPickSeconds, 5, 60, out.topicPickSeconds);
  return out;
}

/** Ranked labels per answer mode: with 極限攻防 on, typing ranked is the duel. */
export function rankedModeLabels(
  labels: Record<AnswerModeId, string>,
  q: QuizDuelDisplay,
): Record<AnswerModeId, string> {
  return q.ranked ? { ...labels, TEXT_ENTRY: '極限攻防' } : labels;
}

/** 極限攻防 rule lines for the ranked page and the friend-room picker. */
export function quizDuelRuleLines(q: QuizDuelDisplay, ranked = false): string[] {
  return [
    '看圖或看題目作答：說出或打出答案，講到關鍵字就算對',
    ...(ranked && q.rankedTopicPick
      ? [
          `開始前各選一個主題（${q.topicPickSeconds} 秒內），第一、二局各用一方的主題${q.legs === 3 ? '，1 比 1 時第三局隨機抽主題' : ''}`,
        ]
      : []),
    `一對一輪流作答，每人各有 ${q.initialSeconds} 秒，只在自己的回合倒數`,
    `答錯扣 ${q.wrongPenaltySeconds} 秒繼續答；跳過扣 ${q.skipPenaltySeconds} 秒換新題`,
    `同一題答錯 ${q.maxWrongPerQuestion} 次會自動換題，不再扣秒`,
    q.legs === 3
      ? `三戰兩勝，第二局交換先手。1 比 1 擲柯基幣決定先手，每人 ${q.deciderSeconds} 秒`
      : q.legs > 1
        ? `共 ${q.legs} 局，第二局換對方先答；局數相同為和局`
        : '一局定勝負，時間先用完的一方落敗',
    '伺服器計時，載入與連線延遲不扣你的秒數',
  ];
}

/** Room options: each field is taken only when it is well formed, so a bad publish cannot empty a picker. */
function mergeRoom(raw: unknown, base: RoomOptions): RoomOptions {
  const out = structuredClone(base);
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  const int = (v: unknown, lo: number, hi: number) =>
    typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
  if (typeof r.comboClimaxDefault === 'boolean') out.comboClimaxDefault = r.comboClimaxDefault;
  if (typeof r.finalBonusDefault === 'boolean') out.finalBonusDefault = r.finalBonusDefault;
  if (int(r.maxPlayers, 2, 12)) out.maxPlayers = r.maxPlayers as number;
  const counts = r.allowedQuestionCounts;
  if (Array.isArray(counts) && counts.length > 0 && counts.every((n) => [10, 15, 20, 30].includes(n as number)))
    out.allowedQuestionCounts = [...new Set(counts as RoomOptions['allowedQuestionCounts'])].sort((a, b) => a - b);
  const times = r.allowedTimesMs as Record<string, unknown> | undefined;
  const defaults = r.defaultTimeMs as Record<string, unknown> | undefined;
  for (const m of ['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const) {
    const t = times?.[m];
    if (Array.isArray(t) && t.length > 0 && t.every((x) => int(x, 5_000, 60_000)))
      out.allowedTimesMs[m] = [...new Set(t as number[])].sort((a, b) => a - b);
    const d = defaults?.[m];
    if (int(d, 5_000, 60_000)) out.defaultTimeMs[m] = d as number;
    if (!out.allowedTimesMs[m].includes(out.defaultTimeMs[m]))
      out.defaultTimeMs[m] = out.allowedTimesMs[m][0] as number;
  }
  return out;
}

export function glyph(c: DisplayConfig, id: ResourceId): string {
  return GLYPHS[c.resources.iconIds[id]] ?? DEFAULT_GLYPH[id];
}

/** "⭐ 120" style amount. */
export function amount(c: DisplayConfig, id: ResourceId, n: number | string): string {
  return `${glyph(c, id)} ${String(n)}`;
}

/** Error texts that name a resource are built from config, not hard-coded. */
export function resourceErrorText(c: DisplayConfig, code: string): string | null {
  const n = c.resources.displayNames;
  switch (code) {
    case 'INSUFFICIENT_PLAY_CREDIT':
      return `${n.play_credit}不足，稍等回復或到補給站兌換。`;
    case 'RESERVE_CAP':
      return `備用${n.play_credit}已滿。`;
    case 'INSUFFICIENT_COINS':
      return `${n.coins}不足。`;
    case 'INSUFFICIENT_GEMS':
      return `${n.gems}不足。`;
    default:
      return null;
  }
}

/** Banner text for a solo answer event. CHECKPOINT shows the deterministic breakdown and the capped amount. */
export function eventText(c: DisplayConfig, e: { type: string; [k: string]: unknown }): string | null {
  const coins = c.resources.displayNames.coins;
  switch (e.type) {
    case 'CHECKPOINT': {
      const b = (e.breakdown ?? {}) as Partial<Record<'base' | 'noDamage' | 'combo' | 'fast' | 'raw', number>>;
      const awarded = typeof e.awarded === 'number' ? e.awarded : 0;
      const chest = e.chest as { tier: { name: string }; drop?: { name?: string; coins: number } } | undefined;
      if (chest)
        return (
          `${chest.tier.name}寶箱 ＋${awarded} ${coins}` +
          (chest.drop?.name ? '・獲得 ' + chest.drop.name : chest.drop?.coins ? '・重複補償 ＋' + chest.drop.coins : '')
        );
      const parts = [
        `基本 ${b.base ?? 0}`,
        b.noDamage ? `無失誤 +${b.noDamage}` : null,
        b.combo ? `連對 +${b.combo}` : null,
        b.fast ? `全快答 +${b.fast}` : null,
      ].filter(Boolean);
      const capped = typeof b.raw === 'number' && awarded < b.raw ? `（今日上限，實得 ${awarded}）` : '';
      return `里程碑達成！${parts.join('、')} → ${amount(c, 'coins', awarded)} ${coins}${capped}`;
    }
    case 'LEVEL_CLEARED':
      // 經典十題 pays for the right answers of each half
      if (typeof e.tenCorrect === 'number')
        return e.awarded ? `答對 ${e.tenCorrect} 題，＋${e.awarded} ${coins}` : null;
      return e.awarded ? `過關！＋${e.awarded} ${coins}` : '過關！';
    case 'LIFE_LOST':
    case 'REVIVE_OFFER':
    case 'FINISHED':
      return null; // shown elsewhere on the screen
    default:
      return null;
  }
}

export interface CueSettings {
  sfx?: boolean;
  feverSfx?: boolean;
  lockSfx?: boolean;
  /** 0–100; 0 silences every cue. */
  volume?: number;
  sfxVolume?: number;
  haptics?: boolean;
}

/** Player choice wins; an unset choice falls back to presentation.audioDefault / hapticsDefault. */
export function cueChannels(
  s: CueSettings,
  c: DisplayConfig,
  cue: 'correct' | 'wrong' | 'lock' | 'fever' | 'stamp',
): { sound: boolean; haptic: boolean } {
  const sfx = s.sfx ?? c.presentation.audioDefault;
  const sound =
    sfx &&
    volumeFraction(s, 'sfx') > 0 &&
    !(cue === 'fever' && s.feverSfx === false) &&
    !(cue === 'lock' && s.lockSfx === false);
  return { sound, haptic: s.haptics ?? c.presentation.hapticsDefault };
}

/** "全天開放" / "每日 20:00–23:00（台灣時間）" / "暫停開放". */
export function scheduleText(q: QueueSchedule): string {
  if (q.alwaysOpen) return '全天開放';
  if (q.windows.length === 0) return '暫停開放';
  return `每日 ${q.windows.map((w) => `${w.start}–${w.end}`).join('、')}（台灣時間）`;
}

/**
 * Whether a ranked queue is open at `nowMs`, by Taipei wall-clock time (UTC+8, no DST). A window whose end is
 * before its start runs past midnight. Only a hint for the button: the server still refuses a closed queue.
 */
export function queueOpenNow(q: QueueSchedule, nowMs: number): boolean {
  if (q.alwaysOpen) return true;
  const t = new Date(nowMs + 8 * 3_600_000);
  const min = t.getUTCHours() * 60 + t.getUTCMinutes();
  const m = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  return q.windows.some((w) => {
    const a = m(w.start);
    const b = m(w.end);
    return a <= b ? min >= a && min < b : min >= a || min < b;
  });
}

/**
 * Reads config `auth` field by field; anything missing or malformed keeps the default (Apple, Google and guest shown,
 * Facebook and email hidden, reminder on every launch), so an older or broken publish never hides every way in.
 */
export function mergeAuth(raw: unknown): DisplayConfig['auth'] {
  const a = (raw ?? {}) as { providers?: Record<string, unknown>; linkReminder?: Record<string, unknown> };
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  const providers: ProviderButtons = {
    apple: bool(a.providers?.apple, DEFAULT_PROVIDER_BUTTONS.apple),
    google: bool(a.providers?.google, DEFAULT_PROVIDER_BUTTONS.google),
    facebook: bool(a.providers?.facebook, DEFAULT_PROVIDER_BUTTONS.facebook),
    email: bool(a.providers?.email, DEFAULT_PROVIDER_BUTTONS.email),
    guest: bool(a.providers?.guest, DEFAULT_PROVIDER_BUTTONS.guest),
  };
  if (!Object.values(providers).some(Boolean)) Object.assign(providers, DEFAULT_PROVIDER_BUTTONS);
  const hours = a.linkReminder?.minHoursBetween;
  return {
    providers,
    linkReminder: {
      enabled: bool(a.linkReminder?.enabled, true),
      minHoursBetween: typeof hours === 'number' && Number.isInteger(hours) && hours >= 0 && hours <= 720 ? hours : 0,
    },
  };
}
