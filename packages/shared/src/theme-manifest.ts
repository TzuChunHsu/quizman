/**
 * Versioned Home Theme Manifest & Extensible Cosmetic Types (V5 Parts B & C).
 *
 * Security invariants (C01):
 * - Declarative tokens and verified asset references only.
 * - No remote JavaScript, HTML scripts, inline event handlers, or executable URLs are permitted.
 * - Unapproved launch themes stay in `DRAFT` status until formal art approval.
 */
import { z } from 'zod';

export const THEME_MANIFEST_SCHEMA_VERSION = 1;

export const COSMETIC_RARITIES = ['COMMON', 'RARE', 'EPIC', 'LEGENDARY', 'COLLECTOR'] as const;
export type CosmeticRarity = (typeof COSMETIC_RARITIES)[number];

export const COSMETIC_ACQUISITION_CHANNELS = [
  'FREE_DEFAULT',
  'COINS',
  'GEMS',
  'ACHIEVEMENT',
  'RANKED_REWARD',
  'SEASONAL_EVENT',
  'FOUNDER_COMMEMORATIVE',
  'CLUB_BENEFIT',
] as const;
export type CosmeticAcquisitionChannel = (typeof COSMETIC_ACQUISITION_CHANNELS)[number];

export const ENTITLEMENT_GRANT_KINDS = ['PERMANENT', 'CLUB_ACCESS'] as const;
export type EntitlementGrantKind = (typeof ENTITLEMENT_GRANT_KINDS)[number];

export const COSMETIC_TYPES = [
  'AVATAR',
  'AVATAR_FRAME',
  'NAMEPLATE',
  'TITLE',
  'HOME_THEME',
  'PROFILE_BACKGROUND',
  'FRIEND_ROOM_THEME',
  'BATTLE_STAGE_THEME',
  'VICTORY_ANIMATION',
  'CORRECT_ANSWER_EFFECT',
  'COUNTDOWN_STYLE',
  'MASCOT_OUTFIT',
  'UI_SOUND_PACK',
  'LOADING_THEME',
] as const;
export type CosmeticType = (typeof COSMETIC_TYPES)[number];

const UNSAFE_EXEC_PATTERN =
  /(?:javascript:|data:text\/html|<script|eval\s*\(|new\s+Function|\.(?:m?js|cjs|html?)(?:$|\?))/i;

const SafeString = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((v) => !UNSAFE_EXEC_PATTERN.test(v), 'executable content or script reference is forbidden');

const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'must be #RRGGBB or #RRGGBBAA');
const Sha256Hex = z.string().regex(/^[a-f0-9]{64}$/, 'must be lowercase 64-char sha256 hex');
const Semver = z.string().regex(/^\d+\.\d+\.\d+$/, 'must be semver X.Y.Z');
const SafeAssetPath = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[a-zA-Z0-9._/@-]+$/, 'invalid asset reference characters')
  .refine((v) => !UNSAFE_EXEC_PATTERN.test(v), 'executable asset reference is forbidden')
  .refine((v) => !v.includes('..'), 'path traversal is forbidden');

export const ThemeColorTokensZ = z.strictObject({
  background: HexColor,
  surface: HexColor,
  surfaceAlt: HexColor,
  textPrimary: HexColor,
  textSecondary: HexColor,
  accent: HexColor,
  accentFill: HexColor,
  border: HexColor,
  navBackground: HexColor,
  navActive: HexColor,
  navInactive: HexColor,
  correct: HexColor,
  wrong: HexColor,
});
export type ThemeColorTokens = z.infer<typeof ThemeColorTokensZ>;

export const ThemeComponentTokensZ = z.strictObject({
  cardRadius: z.number().int().min(0).max(32),
  buttonRadius: z.number().int().min(0).max(999),
  borderWidth: z.number().int().min(0).max(4),
  typographyDisplay: SafeString(40),
  typographyBody: SafeString(40),
  cardElevation: z.enum(['flat', 'lip-sm', 'lip-md']),
});
export type ThemeComponentTokens = z.infer<typeof ThemeComponentTokensZ>;

export const ThemeManifestZ = z
  .strictObject({
    theme_id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,47}$/),
    version: z.number().int().min(1),
    schema_version: z.literal(THEME_MANIFEST_SCHEMA_VERSION),
    min_app_version: Semver,
    asset_hashes: z.record(SafeString(64), Sha256Hex),
    asset_sizes: z.record(SafeString(64), z.number().int().min(0).max(20_000_000)),
    color_tokens: ThemeColorTokensZ,
    component_tokens: ThemeComponentTokensZ,
    asset_references: z.strictObject({
      background: SafeAssetPath.nullable(),
      iconPack: SafeAssetPath.nullable(),
      mascot: SafeAssetPath.nullable(),
      decorative: z.array(SafeAssetPath).max(8),
      loadingBackground: SafeAssetPath.nullable(),
    }),
    animation_references: z.record(SafeString(32), SafeAssetPath),
    audio_references: z.record(SafeString(32), SafeAssetPath),
    fallback_theme_id: z.enum(['classic-light', 'minimal-dark']),
    compatibility_flags: z.strictObject({
      supportsDarkMode: z.boolean(),
      supportsReducedMotion: z.boolean(),
      isDynamic: z.boolean(),
      prefersWifiDownload: z.boolean(),
    }),
  })
  .superRefine((m, ctx) => {
    const totalBytes = Object.values(m.asset_sizes).reduce((a, b) => a + b, 0);
    // Static budget: 3 MB; Dynamic budget: 10 MB (C02)
    const maxBudget = m.compatibility_flags.isDynamic ? 10 * 1024 * 1024 : 3 * 1024 * 1024;
    if (totalBytes > maxBudget) {
      ctx.addIssue({
        code: 'custom',
        message: `total asset size ${totalBytes} exceeds ${m.compatibility_flags.isDynamic ? '10 MB dynamic' : '3 MB static'} budget`,
        path: ['asset_sizes'],
      });
    }
    for (const key of Object.keys(m.asset_hashes)) {
      if (!(key in m.asset_sizes)) {
        ctx.addIssue({ code: 'custom', message: `missing asset_sizes entry for ${key}`, path: ['asset_sizes', key] });
      }
    }
  });
export type ThemeManifest = z.infer<typeof ThemeManifestZ>;

export function validateThemeManifest(
  raw: unknown,
): { ok: true; manifest: ThemeManifest } | { ok: false; errors: string[] } {
  const res = ThemeManifestZ.safeParse(raw);
  if (res.success) return { ok: true, manifest: res.data };
  return { ok: false, errors: res.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
}

/** Compare semver strings X.Y.Z: returns -1 if a < b, 0 if equal, 1 if a > b. */
export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

export function isThemeCompatible(manifest: ThemeManifest, appVersion: string): boolean {
  return (
    manifest.schema_version === THEME_MANIFEST_SCHEMA_VERSION &&
    compareSemver(appVersion, manifest.min_app_version) >= 0
  );
}

export interface LaunchHomeThemeCatalogItem {
  themeId: string;
  nameEn: string;
  nameZhTW: string;
  rarity: CosmeticRarity;
  channel: CosmeticAcquisitionChannel;
  /** Built-in defaults are PUBLISHED; unapproved themes remain DRAFT until formal art sign-off (B03). */
  publishStatus: 'PUBLISHED' | 'DRAFT';
  isDynamic: boolean;
  /** Managed in CMS; null means free or pending CMS economic approval (never hardcoded unapproved prices). */
  cmsPriceManaged: boolean;
  manifest: ThemeManifest;
}

const baseComponentTokens: ThemeComponentTokens = {
  cardRadius: 14,
  buttonRadius: 14,
  borderWidth: 1,
  typographyDisplay: 'QuizManRound',
  typographyBody: 'System',
  cardElevation: 'lip-sm',
};

function makeLaunchTheme(
  id: string,
  nameEn: string,
  nameZhTW: string,
  rarity: CosmeticRarity,
  channel: CosmeticAcquisitionChannel,
  publishStatus: 'PUBLISHED' | 'DRAFT',
  isDynamic: boolean,
  fallback: 'classic-light' | 'minimal-dark',
  colors: ThemeColorTokens,
): LaunchHomeThemeCatalogItem {
  return {
    themeId: id,
    nameEn,
    nameZhTW,
    rarity,
    channel,
    publishStatus,
    isDynamic,
    cmsPriceManaged: channel === 'COINS' || channel === 'GEMS',
    manifest: {
      theme_id: id,
      version: 1,
      schema_version: THEME_MANIFEST_SCHEMA_VERSION,
      min_app_version: '1.0.0',
      asset_hashes: {},
      asset_sizes: {},
      color_tokens: colors,
      component_tokens: { ...baseComponentTokens },
      asset_references: {
        background: null,
        iconPack: null,
        mascot: null,
        decorative: [],
        loadingBackground: null,
      },
      animation_references: {},
      audio_references: {},
      fallback_theme_id: fallback,
      compatibility_flags: {
        supportsDarkMode: fallback === 'minimal-dark',
        supportsReducedMotion: true,
        isDynamic,
        prefersWifiDownload: isDynamic,
      },
    },
  };
}

/**
 * Planned 14 launch home themes (B03).
 * Only Classic Light and Minimal Dark are PUBLISHED built-in defaults; all other 12 stay DRAFT until art & CMS price approval.
 */
export const LAUNCH_HOME_THEMES: readonly LaunchHomeThemeCatalogItem[] = [
  makeLaunchTheme(
    'classic-light',
    'Classic Light',
    '經典亮白',
    'COMMON',
    'FREE_DEFAULT',
    'PUBLISHED',
    false,
    'classic-light',
    {
      background: '#FAF8F4',
      surface: '#FFFFFF',
      surfaceAlt: '#F2EFE9',
      textPrimary: '#1A1C24',
      textSecondary: '#5A6070',
      accent: '#D94336',
      accentFill: '#D94336',
      border: '#E4DFD5',
      navBackground: '#FFFFFF',
      navActive: '#D94336',
      navInactive: '#7A8090',
      correct: '#1F7A55',
      wrong: '#C8283A',
    },
  ),
  makeLaunchTheme(
    'minimal-dark',
    'Minimal Dark',
    '極簡深邃',
    'COMMON',
    'FREE_DEFAULT',
    'PUBLISHED',
    false,
    'minimal-dark',
    {
      background: '#11141C',
      surface: '#1A1F2B',
      surfaceAlt: '#232938',
      textPrimary: '#F4F5F8',
      textSecondary: '#A6AEBF',
      accent: '#F26457',
      accentFill: '#D94336',
      border: '#2E3648',
      navBackground: '#161B26',
      navActive: '#F26457',
      navInactive: '#7E8799',
      correct: '#34B37E',
      wrong: '#F26457',
    },
  ),
  makeLaunchTheme('matcha-kyoto', 'Matcha Kyoto', '京都抹茶', 'RARE', 'COINS', 'DRAFT', false, 'classic-light', {
    background: '#F4F6F0',
    surface: '#FFFFFF',
    surfaceAlt: '#E7EDE0',
    textPrimary: '#1E2A1E',
    textSecondary: '#516351',
    accent: '#4F7A46',
    accentFill: '#4F7A46',
    border: '#D2DEC9',
    navBackground: '#FFFFFF',
    navActive: '#4F7A46',
    navInactive: '#778A74',
    correct: '#2E7D4F',
    wrong: '#C2413B',
  }),
  makeLaunchTheme('ocean-story', 'Ocean Story', '海洋物語', 'RARE', 'COINS', 'DRAFT', false, 'classic-light', {
    background: '#F0F6FA',
    surface: '#FFFFFF',
    surfaceAlt: '#E1EEF6',
    textPrimary: '#142636',
    textSecondary: '#4B647A',
    accent: '#1F6FA8',
    accentFill: '#1F6FA8',
    border: '#C8DDEA',
    navBackground: '#FFFFFF',
    navActive: '#1F6FA8',
    navInactive: '#6E8BA3',
    correct: '#1F7A55',
    wrong: '#C8283A',
  }),
  makeLaunchTheme('warm-corgi', 'Warm Corgi', '暖暖柯基', 'RARE', 'COINS', 'DRAFT', false, 'classic-light', {
    background: '#FDF7EE',
    surface: '#FFFFFF',
    surfaceAlt: '#F7EBD9',
    textPrimary: '#2D2016',
    textSecondary: '#6F5845',
    accent: '#C96F28',
    accentFill: '#C96F28',
    border: '#EAD8C0',
    navBackground: '#FFFFFF',
    navActive: '#C96F28',
    navInactive: '#947B66',
    correct: '#1F7A55',
    wrong: '#C8283A',
  }),
  makeLaunchTheme('midnight-sky', 'Midnight Sky', '午夜星空', 'EPIC', 'GEMS', 'DRAFT', true, 'minimal-dark', {
    background: '#0D1326',
    surface: '#161F3B',
    surfaceAlt: '#1F2B50',
    textPrimary: '#F2F5FF',
    textSecondary: '#9CA8CC',
    accent: '#7B96FF',
    accentFill: '#4B6BE6',
    border: '#2B3A66',
    navBackground: '#121A33',
    navActive: '#7B96FF',
    navInactive: '#7582A8',
    correct: '#34B37E',
    wrong: '#F26457',
  }),
  makeLaunchTheme('sakura-garden', 'Sakura Garden', '櫻花庭園', 'EPIC', 'GEMS', 'DRAFT', true, 'classic-light', {
    background: '#FDF4F6',
    surface: '#FFFFFF',
    surfaceAlt: '#F8E6EB',
    textPrimary: '#2E1A22',
    textSecondary: '#6F4F5C',
    accent: '#C94B72',
    accentFill: '#C94B72',
    border: '#ECCCD6',
    navBackground: '#FFFFFF',
    navActive: '#C94B72',
    navInactive: '#967281',
    correct: '#1F7A55',
    wrong: '#C8283A',
  }),
  makeLaunchTheme('cyber-future', 'Cyber Future', '賽博未來', 'EPIC', 'GEMS', 'DRAFT', true, 'minimal-dark', {
    background: '#0B0F1A',
    surface: '#141B2D',
    surfaceAlt: '#1D2640',
    textPrimary: '#ECF9FF',
    textSecondary: '#8EA8C3',
    accent: '#22C6D6',
    accentFill: '#0D8FA0',
    border: '#243554',
    navBackground: '#101626',
    navActive: '#22C6D6',
    navInactive: '#6B829E',
    correct: '#2DD49A',
    wrong: '#FF5E7E',
  }),
  makeLaunchTheme('aurora', 'Aurora', '極光幻境', 'EPIC', 'GEMS', 'DRAFT', true, 'minimal-dark', {
    background: '#0D191E',
    surface: '#14262E',
    surfaceAlt: '#1C343F',
    textPrimary: '#EFFBF8',
    textSecondary: '#94B8B3',
    accent: '#3AD1A5',
    accentFill: '#1B8C6B',
    border: '#254450',
    navBackground: '#102026',
    navActive: '#3AD1A5',
    navInactive: '#6E948E',
    correct: '#3AD1A5',
    wrong: '#F26457',
  }),
  makeLaunchTheme('vintage-library', 'Vintage Library', '復古書房', 'EPIC', 'GEMS', 'DRAFT', false, 'classic-light', {
    background: '#F5EFE4',
    surface: '#FCF9F2',
    surfaceAlt: '#E9DFCE',
    textPrimary: '#2A2118',
    textSecondary: '#635343',
    accent: '#8C4A27',
    accentFill: '#8C4A27',
    border: '#D9CBB5',
    navBackground: '#FCF9F2',
    navActive: '#8C4A27',
    navInactive: '#8A7865',
    correct: '#2E6F4E',
    wrong: '#B33232',
  }),
  makeLaunchTheme('golden-palace', 'Golden Palace', '金輝殿堂', 'LEGENDARY', 'GEMS', 'DRAFT', true, 'minimal-dark', {
    background: '#17130C',
    surface: '#231C12',
    surfaceAlt: '#302619',
    textPrimary: '#FCF5E5',
    textSecondary: '#C2B18E',
    accent: '#E2B44F',
    accentFill: '#A87D22',
    border: '#473924',
    navBackground: '#1D170E',
    navActive: '#E2B44F',
    navInactive: '#948364',
    correct: '#34B37E',
    wrong: '#F26457',
  }),
  makeLaunchTheme(
    'starry-traveler',
    'Starry Traveler',
    '星際旅人',
    'LEGENDARY',
    'GEMS',
    'DRAFT',
    true,
    'minimal-dark',
    {
      background: '#0E0D1F',
      surface: '#191733',
      surfaceAlt: '#242147',
      textPrimary: '#F4F2FF',
      textSecondary: '#A8A2CC',
      accent: '#A98BFF',
      accentFill: '#6E4FD6',
      border: '#343061',
      navBackground: '#141229',
      navActive: '#A98BFF',
      navInactive: '#7E78A3',
      correct: '#34B37E',
      wrong: '#F26457',
    },
  ),
  makeLaunchTheme(
    'knowledge-champion',
    'Knowledge Champion',
    '知識王者',
    'COLLECTOR',
    'ACHIEVEMENT',
    'DRAFT',
    true,
    'classic-light',
    {
      background: '#F7F5F0',
      surface: '#FFFFFF',
      surfaceAlt: '#EFEAE0',
      textPrimary: '#1A1C24',
      textSecondary: '#585E6E',
      accent: '#B58222',
      accentFill: '#9A6D18',
      border: '#DFD5C2',
      navBackground: '#FFFFFF',
      navActive: '#9A6D18',
      navInactive: '#7B808E',
      correct: '#1F7A55',
      wrong: '#C8283A',
    },
  ),
  makeLaunchTheme(
    'founders-edition',
    "Founder's Edition",
    '初代紀念版',
    'COLLECTOR',
    'FOUNDER_COMMEMORATIVE',
    'DRAFT',
    true,
    'minimal-dark',
    {
      background: '#141418',
      surface: '#1F2026',
      surfaceAlt: '#2B2C34',
      textPrimary: '#F7F5F0',
      textSecondary: '#ADA9A0',
      accent: '#D69F4E',
      accentFill: '#A6752D',
      border: '#3E3C38',
      navBackground: '#191A1F',
      navActive: '#D69F4E',
      navInactive: '#87837A',
      correct: '#34B37E',
      wrong: '#F26457',
    },
  ),
];
