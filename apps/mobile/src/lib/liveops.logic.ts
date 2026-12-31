/**
 * 2026Q4 live-ops on the client (docs/ECONOMY_REWORK_2026Q4.md, docs/ADS_AND_IAP_INTEGRATION_STATUS.md): what the
 * rewarded-ad buttons, 每週補給, the daily-plays rewards and 俱樂部月卡 show. Pure: the screens pass in what
 * `GET /v1/liveops` returned. The server decides every reward; nothing here sends an amount.
 *
 * Only opt-in rewarded ads. A configured native build and an enabled server placement are both required.
 */
export type AdPlacement = 'reviveClassic' | 'sparksRecharge' | 'resultCoinsDouble' | 'shopDailyGems' | 'shopFreeCoins';
export type AdReason = 'OK' | 'FLAG_OFF' | 'NO_PROVIDER' | 'DAILY_LIMIT' | 'COOLDOWN' | 'GUEST' | 'NOT_MIGRATED';

export interface PlacementStatus {
  placement: AdPlacement;
  available: boolean;
  reason: AdReason;
  usedToday: number;
  perDay: number;
  nextAvailableAt: string | null;
  reward: {
    lives?: number;
    credits?: number;
    coinsMultiplier?: number;
    maxBonus?: number;
    gems?: number;
    coins?: number;
  };
}

export interface LiveOps {
  /** the Owner has push notifications switched on (ADR 0049) */
  push?: boolean;
  ads: {
    provider: 'none' | 'mock' | 'admob' | 'levelplay';
    placements: PlacementStatus[];
  };
  /** the store of this phone can sell something now */
  topUps?: boolean;
  clubPass:
    | null
    | { active: false }
    | {
        active: true;
        endsAt: string;
        daysLeft: number;
        dailyGems: number;
        dailyCoins?: number;
        dailyClaimed: boolean;
        sparksCapBonus: number;
        badge: boolean;
      };
  weeklySupply: null | {
    days: { coins?: number; gems?: number; credits?: number }[];
    claimedDays: number;
    claimedToday: boolean;
    nextDay: number | null;
  };
  dailyPlays: null | {
    plays: number;
    tiers: { plays: number; coins?: number; credits?: number; reached: boolean; claimed: boolean }[];
  };
}

export function clubReady(pass: LiveOps['clubPass'] | undefined) {
  return !!pass?.active && !pass.dailyClaimed && (pass.dailyGems > 0 || (pass.dailyCoins ?? 0) > 0);
}

/** The server's reward timezone is fixed to Taipei. A pass can also roll over mid-day. */
export function nextRewardRefresh(now: number, endsAt?: string) {
  const day = 86_400_000;
  const midnight = now + day - ((now + 8 * 3_600_000) % day);
  const end = Date.parse(endsAt ?? '');
  return end > now ? Math.min(midnight, end) : midnight;
}

export interface Names {
  coins: string;
  gems: string;
  credits: string;
}

/** Each platform has a separate JSON map of placement to full unit id. Invalid or shared units fail closed. */
export function unitFor(publisher: unknown, raw: string | undefined, placement: AdPlacement): string | null {
  if (typeof publisher !== 'string' || !/^ca-app-pub-\d{16}$/.test(publisher) || !raw) return null;
  try {
    const map = JSON.parse(raw);
    const unit = map[placement];
    if (typeof unit !== 'string' || !unit.startsWith(publisher + '/') || !/^ca-app-pub-\d{16}\/\d{10}$/.test(unit))
      return null;
    return Object.values(map).filter((x) => x === unit).length === 1 ? unit : null;
  } catch {
    return null;
  }
}
export function canPlayAd(provider: LiveOps['ads']['provider'], isDevBuild: boolean, unit?: string | null): boolean {
  if (provider === 'levelplay') return !!unit?.startsWith('lp/');
  return provider === 'admob' ? !!unit?.startsWith('ca-app-pub-') : provider === 'mock' && isDevBuild;
}

/** The reward line on an ad button, e.g. 「+2 靈感」. */
export function rewardText(p: PlacementStatus, names: Names): string {
  const r = p.reward;
  if (r.lives) return `+${r.lives} 條命`;
  if (r.credits) return `+${r.credits} ${names.credits}`;
  if (r.coinsMultiplier) return `${names.coins} ×${r.coinsMultiplier}（最多 +${r.maxBonus ?? 0}）`;
  if (r.gems) return `+${r.gems} ${names.gems}`;
  if (r.coins) return `+${r.coins} ${names.coins}`;
  return '';
}

export type AdButton =
  | { kind: 'ad'; label: string; caption: string }
  | { kind: 'off'; label: string; caption: string }
  /** no adverts in this build or on this server: there is nothing to show, not even a dead key */
  | { kind: 'none'; label: string; caption: string };

function minutesUntil(iso: string | null, now: number): number {
  if (!iso) return 0;
  return Math.max(1, Math.ceil((Date.parse(iso) - now) / 60_000));
}

/**
 * What one placement's button shows. The
 * button is live only when the build can play the provider's ad; every other state says plainly why not.
 */
export function adButton(
  p: PlacementStatus | undefined,
  names: Names,
  opts: { canPlay: boolean; now: number },
): AdButton {
  const none: AdButton = { kind: 'none', label: '', caption: '' };
  if (!p) return none;
  const reward = rewardText(p, names);
  const left = `今天還有 ${Math.max(0, p.perDay - p.usedToday)} 次`;
  switch (p.reason) {
    case 'DAILY_LIMIT':
      return { kind: 'off', label: reward, caption: '今天的次數用完了，明天再來' };
    case 'COOLDOWN':
      return { kind: 'off', label: reward, caption: `${minutesUntil(p.nextAvailableAt, opts.now)} 分鐘後可以再領` };
    case 'GUEST':
      return { kind: 'off', label: reward, caption: '綁定帳號後可以領' };
    case 'OK':
      if (p.available && opts.canPlay) return { kind: 'ad', label: `看廣告 ${reward}`, caption: left };
      return none;
    default:
      return none;
  }
}

export function placement(l: LiveOps | undefined, p: AdPlacement): PlacementStatus | undefined {
  return l?.ads.placements.find((x) => x.placement === p);
}

/** One 每週補給 day's reward as a short line. */
export function supplyDayText(d: { coins?: number; gems?: number; credits?: number }, names: Names): string {
  const parts: string[] = [];
  if (d.coins) parts.push(`${d.coins} ${names.coins}`);
  if (d.gems) parts.push(`${d.gems} ${names.gems}`);
  if (d.credits) parts.push(`${d.credits} ${names.credits}`);
  return parts.join(' + ');
}

/** The next daily-plays tier to show: the first claimable one, else the next unreached one, else null (all done). */
export function nextPlaysTier(d: LiveOps['dailyPlays']) {
  if (!d) return null;
  return d.tiers.find((t) => t.reached && !t.claimed) ?? d.tiers.find((t) => !t.reached) ?? null;
}

/** The live-ops status with one 今日寶箱 opened, as the server's next answer will show it. */
export function withClaimedTier(l: LiveOps, plays: number): LiveOps {
  if (!l.dailyPlays) return l;
  const tiers = l.dailyPlays.tiers.map((t) => (t.plays === plays ? { ...t, claimed: true } : t));
  return { ...l, dailyPlays: { ...l.dailyPlays, tiers } };
}
