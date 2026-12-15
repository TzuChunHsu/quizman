/**
 * Internationalization & Market Pool Separation (V5 Part H).
 *
 * Language (script/locale) is strictly separated from Market (region/culture).
 * Traditional Chinese (`zh-Hant` / `zh-TW` / `zh-HK` / `zh-MO`) does NOT imply Taiwan-only trivia.
 * Cross-region Ranked matches prioritize shared pools (`GLOBAL`, `ZH_COMMON`), while local/topic modes
 * include market-specific pools (`TW_LOCAL`, `HK_LOCAL`, `MO_LOCAL`).
 */
import { z } from 'zod';

export const SUPPORTED_LOCALES = ['zh-TW', 'zh-HK', 'zh-MO', 'en'] as const;
export type LocaleCode = (typeof SUPPORTED_LOCALES)[number];

export const SUPPORTED_MARKETS = ['TW', 'HK', 'MO', 'GLOBAL'] as const;
export type MarketCode = (typeof SUPPORTED_MARKETS)[number];

export const QUESTION_POOLS = ['GLOBAL', 'ZH_COMMON', 'TW_LOCAL', 'HK_LOCAL', 'MO_LOCAL'] as const;
export type QuestionPoolId = (typeof QUESTION_POOLS)[number];

export const LocaleCodeZ = z.enum(SUPPORTED_LOCALES);
export const MarketCodeZ = z.enum(SUPPORTED_MARKETS);
export const QuestionPoolIdZ = z.enum(QUESTION_POOLS);

export interface MarketProfile {
  market: MarketCode;
  defaultLocale: LocaleCode;
  timezone: string;
  /** Pools eligible for solo/topic/friend local play, in priority order. */
  localPools: readonly QuestionPoolId[];
  /** Pools eligible for cross-region competitive Ranked play. */
  crossRegionPools: readonly QuestionPoolId[];
}

export const MARKET_PROFILES: Record<MarketCode, MarketProfile> = {
  TW: {
    market: 'TW',
    defaultLocale: 'zh-TW',
    timezone: 'Asia/Taipei',
    localPools: ['TW_LOCAL', 'ZH_COMMON', 'GLOBAL'],
    crossRegionPools: ['ZH_COMMON', 'GLOBAL'],
  },
  HK: {
    market: 'HK',
    defaultLocale: 'zh-HK',
    timezone: 'Asia/Hong_Kong',
    localPools: ['HK_LOCAL', 'ZH_COMMON', 'GLOBAL'],
    crossRegionPools: ['ZH_COMMON', 'GLOBAL'],
  },
  MO: {
    market: 'MO',
    defaultLocale: 'zh-MO',
    timezone: 'Asia/Macau',
    localPools: ['MO_LOCAL', 'ZH_COMMON', 'GLOBAL'],
    crossRegionPools: ['ZH_COMMON', 'GLOBAL'],
  },
  GLOBAL: {
    market: 'GLOBAL',
    defaultLocale: 'en',
    timezone: 'UTC',
    localPools: ['GLOBAL'],
    crossRegionPools: ['GLOBAL'],
  },
};

export type PoolResolutionMode = 'CLASSIC' | 'TOPIC' | 'DAILY' | 'FRIEND_ROOM' | 'RANKED_LOCAL' | 'RANKED_CROSS_REGION';

/**
 * Resolve eligible question pools for one or more player markets.
 * When players come from different markets (e.g. TW vs HK in Ranked), only the intersection of their
 * cross-region pools is returned so neither player gets an unfair local trivia advantage.
 */
export function resolveEligiblePools(markets: readonly MarketCode[], mode: PoolResolutionMode): QuestionPoolId[] {
  const unique = [...new Set(markets.length ? markets : (['TW'] as const))];
  if (unique.length === 1 && mode !== 'RANKED_CROSS_REGION') {
    return [...MARKET_PROFILES[unique[0]!].localPools];
  }
  const sets = unique.map((m) => new Set(MARKET_PROFILES[m].crossRegionPools));
  const shared = QUESTION_POOLS.filter((p) => sets.every((s) => s.has(p)));
  return shared.length ? shared : ['GLOBAL'];
}

export interface LocalizedFactVariant {
  factFamilyId: string;
  locale: LocaleCode;
  market: MarketCode;
  pool: QuestionPoolId;
  stem: string;
  regionalAliases: string[];
  culturalNote?: string;
}

/** Pick the best localized variant for a requested (locale, market) pair without duplicating fact families. */
export function pickLocalizedVariant(
  variants: readonly LocalizedFactVariant[],
  locale: LocaleCode,
  market: MarketCode,
): LocalizedFactVariant | null {
  if (!variants.length) return null;
  // 1. Exact locale + market match
  const exact = variants.find((v) => v.locale === locale && v.market === market);
  if (exact) return exact;
  // 2. Same locale, shared pool
  const sameLocale = variants.find((v) => v.locale === locale && (v.pool === 'ZH_COMMON' || v.pool === 'GLOBAL'));
  if (sameLocale) return sameLocale;
  // 3. Traditional Chinese fallback across zh-TW/zh-HK/zh-MO
  if (locale.startsWith('zh-')) {
    const zhFallback = variants.find((v) => v.locale.startsWith('zh-'));
    if (zhFallback) return zhFallback;
  }
  // 4. Global fallback
  return variants.find((v) => v.pool === 'GLOBAL') ?? variants[0]!;
}
