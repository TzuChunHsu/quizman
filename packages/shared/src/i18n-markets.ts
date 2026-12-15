/**
 * Localization & Market Pool Separation (V5 Section 3).
 *
 * Approved initial launch markets are exclusively:
 * - Taiwan (`TW` / `zh-TW`)
 * - Hong Kong (`HK` / `zh-HK`)
 * - Macau (`MO` / `zh-MO`)
 *
 * Language (locale) is strictly separated from Market (region/culture).
 * Traditional Chinese does NOT imply Taiwan-only trivia.
 * Cross-region Ranked matches restrict selection to the shared Chinese pool (`ZH_COMMON`)
 * so players from one region are never favored by region-specific local trivia.
 */
import { z } from 'zod';

export const SUPPORTED_LOCALES = ['zh-TW', 'zh-HK', 'zh-MO'] as const;
export type LocaleCode = (typeof SUPPORTED_LOCALES)[number];

export const SUPPORTED_MARKETS = ['TW', 'HK', 'MO'] as const;
export type MarketCode = (typeof SUPPORTED_MARKETS)[number];

export const QUESTION_POOLS = ['ZH_COMMON', 'TW_LOCAL', 'HK_LOCAL', 'MO_LOCAL'] as const;
export type QuestionPoolId = (typeof QUESTION_POOLS)[number];

export const LocaleCodeZ = z.enum(SUPPORTED_LOCALES);
export const MarketCodeZ = z.enum(SUPPORTED_MARKETS);
export const QuestionPoolIdZ = z.enum(QUESTION_POOLS);

export interface MarketProfile {
  market: MarketCode;
  defaultLocale: LocaleCode;
  timezone: string;
  /** Pools eligible for solo/topic/friend/regional play, in priority order. */
  localPools: readonly QuestionPoolId[];
  /** Pools eligible for cross-region competitive Ranked play (shared Chinese pool only). */
  crossRegionPools: readonly QuestionPoolId[];
}

export const MARKET_PROFILES: Record<MarketCode, MarketProfile> = {
  TW: {
    market: 'TW',
    defaultLocale: 'zh-TW',
    timezone: 'Asia/Taipei',
    localPools: ['TW_LOCAL', 'ZH_COMMON'],
    crossRegionPools: ['ZH_COMMON'],
  },
  HK: {
    market: 'HK',
    defaultLocale: 'zh-HK',
    timezone: 'Asia/Hong_Kong',
    localPools: ['HK_LOCAL', 'ZH_COMMON'],
    crossRegionPools: ['ZH_COMMON'],
  },
  MO: {
    market: 'MO',
    defaultLocale: 'zh-MO',
    timezone: 'Asia/Macau',
    localPools: ['MO_LOCAL', 'ZH_COMMON'],
    crossRegionPools: ['ZH_COMMON'],
  },
};

export type PoolResolutionMode = 'CLASSIC' | 'TOPIC' | 'DAILY' | 'FRIEND_ROOM' | 'RANKED_LOCAL' | 'RANKED_CROSS_REGION';

/**
 * Resolve eligible question pools for one or more player markets.
 * When players come from different approved markets (e.g. TW vs HK or MO in Ranked),
 * only the shared Chinese pool (`ZH_COMMON`) is returned so neither player gets a local trivia advantage.
 */
export function resolveEligiblePools(markets: readonly MarketCode[], mode: PoolResolutionMode): QuestionPoolId[] {
  const unique = [...new Set(markets.length ? markets : (['TW'] as const))];
  if (unique.length === 1 && mode !== 'RANKED_CROSS_REGION') {
    return [...MARKET_PROFILES[unique[0]!].localPools];
  }
  const sets = unique.map((m) => new Set(MARKET_PROFILES[m].crossRegionPools));
  const shared = QUESTION_POOLS.filter((p) => sets.every((s) => s.has(p)));
  return shared.length ? shared : ['ZH_COMMON'];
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

/** Pick the best Traditional Chinese localized variant for a requested (locale, market) pair without duplicating fact families. */
export function pickLocalizedVariant(
  variants: readonly LocalizedFactVariant[],
  locale: LocaleCode,
  market: MarketCode,
): LocalizedFactVariant | null {
  if (!variants.length) return null;
  // 1. Exact locale + market match
  const exact = variants.find((v) => v.locale === locale && v.market === market);
  if (exact) return exact;
  // 2. Same locale, shared Chinese pool
  const sameLocale = variants.find((v) => v.locale === locale && v.pool === 'ZH_COMMON');
  if (sameLocale) return sameLocale;
  // 3. Shared Chinese pool fallback across zh-TW/zh-HK/zh-MO
  const zhCommon = variants.find((v) => v.pool === 'ZH_COMMON');
  if (zhCommon) return zhCommon;
  // 4. Remaining Traditional Chinese variant
  return variants[0]!;
}
