/**
 * Cosmetic type registry, data part (docs/COSMETIC_ASSETS.md, ADR 0029, task ASSET-01). Plain data with no imports so
 * the mobile app and the Directus hook can mirror it; their tests compare their copies with this file.
 *
 * - `variants` are the files the CMS pipeline produces for one asset version; all of them are WebP (PNG-like variants
 *   are lossless WebP). `use` says which API payloads carry a variant (list, detail, equipped, match).
 * - `budget.maxBytes` is the hard limit, enforced by the API on upload and at publish. `targetBytes` and `warnBytes`
 *   are only defaults for the CMS-editable config `cosmetics.budgets`, which can never exceed `maxBytes`.
 * - `renderedByClient` turns on per type once the app can draw it (ASSET-15). An item of a type the app cannot draw
 *   cannot go on sale.
 */
export const COSMETIC_TYPES = [
  'avatar',
  'frame',
  'nameplate',
  'title',
  'emote_pack',
  'profile_background',
  'battle_background',
  'vs_banner',
  'answer_effect',
  'victory_animation',
  // the animal on a player's end of the rope (docs/COSMETIC_ASSETS.md)
  'tug_pet',
  'bundle',
] as const;
export type CosmeticType = (typeof COSMETIC_TYPES)[number];

export const VARIANT_USES = ['list', 'detail', 'equipped', 'match'] as const;
export type VariantUse = (typeof VARIANT_USES)[number];

export interface VariantBudget {
  targetBytes: number;
  warnBytes: number;
  maxBytes: number;
}

export interface VariantData {
  name: string;
  width: number;
  height: number;
  /** resize the master; extract a region of the master and resize it; or take an extra source as it is */
  derive: 'resize' | 'extract' | 'exact';
  extract?: { left: number; top: number; width: number; height: number };
  /** which uploaded file the variant comes from (default: the master) */
  from?: 'master' | 'sprite';
  lossless?: boolean;
  budget: VariantBudget;
  use: VariantUse[];
}

export interface CosmeticTypeData {
  type: CosmeticType;
  master: { width: number; height: number; alpha: boolean };
  variants: VariantData[];
  /** emote packs take a list of sticker pictures, animations take a sprite sheet */
  extraSources?: 'stickers' | 'sprite';
  /** per-sticker variants of an emote pack, named `sticker_<id>_<name>` in an asset version's files */
  stickerVariants?: VariantData[];
  renderedByClient: boolean;
  minAppVersion: string;
}

const kb = (target: number, warn: number, max: number): VariantBudget => ({
  targetBytes: target * 1000,
  warnBytes: warn * 1000,
  maxBytes: max * 1000,
});

const square = (
  name: string,
  side: number,
  budget: VariantBudget,
  use: VariantUse[],
  lossless = false,
): VariantData => ({
  name,
  width: side,
  height: side,
  derive: 'resize',
  ...(lossless ? { lossless } : {}),
  budget,
  use,
});

export const COSMETIC_TYPE_DATA: Record<CosmeticType, CosmeticTypeData> = {
  avatar: {
    type: 'avatar',
    master: { width: 1024, height: 1024, alpha: false },
    variants: [
      square('icon', 96, kb(8, 12, 30), ['list', 'match']),
      square('thumb', 256, kb(20, 30, 80), ['list', 'equipped']),
      square('full', 1024, kb(100, 150, 400), ['detail']),
    ],
    renderedByClient: true,
    minAppVersion: '0.1.0',
  },
  frame: {
    type: 'frame',
    master: { width: 1024, height: 1024, alpha: true },
    variants: [
      square('icon', 96, kb(10, 15, 30), ['list', 'match']),
      square('thumb', 256, kb(30, 40, 100), ['list', 'equipped']),
      square('full', 1024, kb(150, 200, 500), ['detail']),
    ],
    renderedByClient: true,
    minAppVersion: '0.1.0',
  },
  nameplate: {
    type: 'nameplate',
    master: { width: 1200, height: 240, alpha: true },
    variants: [
      {
        name: 'preview_short',
        width: 294,
        height: 120,
        derive: 'extract',
        extract: { left: 0, top: 0, width: 588, height: 240 },
        budget: kb(15, 25, 60),
        use: ['list'],
      },
      {
        name: 'slice_left',
        width: 280,
        height: 240,
        derive: 'extract',
        extract: { left: 0, top: 0, width: 280, height: 240 },
        lossless: true,
        budget: kb(10, 20, 50),
        use: ['equipped', 'match'],
      },
      {
        name: 'slice_mid',
        width: 8,
        height: 240,
        derive: 'extract',
        extract: { left: 280, top: 0, width: 8, height: 240 },
        lossless: true,
        budget: kb(10, 20, 50),
        use: ['equipped', 'match'],
      },
      {
        name: 'slice_right',
        width: 160,
        height: 240,
        derive: 'extract',
        extract: { left: 1040, top: 0, width: 160, height: 240 },
        lossless: true,
        budget: kb(10, 20, 50),
        use: ['equipped', 'match'],
      },
      // the whole picture, used everywhere: the scene is painted on the right half, which no cut shows (2026-12-22)
      {
        name: 'full',
        width: 1200,
        height: 240,
        derive: 'resize',
        budget: kb(50, 80, 200),
        use: ['list', 'detail', 'equipped', 'match'],
      },
      {
        name: 'preview_long',
        width: 582,
        height: 120,
        derive: 'extract',
        extract: { left: 0, top: 0, width: 1164, height: 240 },
        budget: kb(15, 25, 60),
        use: ['detail'],
      },
    ],
    renderedByClient: true,
    minAppVersion: '0.1.0',
  },
  title: {
    type: 'title',
    master: { width: 512, height: 512, alpha: true },
    variants: [
      square('icon_small', 48, kb(5, 10, 20), ['list', 'equipped'], true),
      square('icon', 128, kb(10, 20, 50), ['detail'], true),
    ],
    renderedByClient: true,
    minAppVersion: '0.1.0',
  },
  // hand-painted stickers: lossless files of them are two to three times over the limits
  emote_pack: {
    type: 'emote_pack',
    master: { width: 512, height: 512, alpha: true },
    variants: [square('thumb', 256, kb(10, 15, 40), ['list']), square('full', 512, kb(40, 60, 150), ['detail'])],
    extraSources: 'stickers',
    stickerVariants: [
      square('thumb', 128, kb(10, 15, 40), ['detail']),
      square('full', 512, kb(40, 60, 150), ['detail']),
    ],
    renderedByClient: true,
    minAppVersion: '0.1.0',
  },
  profile_background: {
    type: 'profile_background',
    master: { width: 1080, height: 1920, alpha: false },
    variants: [
      { name: 'thumb', width: 270, height: 480, derive: 'resize', budget: kb(15, 25, 60), use: ['list'] },
      {
        name: 'full',
        width: 1080,
        height: 1920,
        derive: 'resize',
        budget: kb(200, 300, 700),
        use: ['detail', 'equipped'],
      },
    ],
    renderedByClient: true,
    minAppVersion: '0.1.0',
  },
  battle_background: {
    type: 'battle_background',
    master: { width: 1080, height: 1920, alpha: false },
    variants: [
      { name: 'thumb', width: 270, height: 480, derive: 'resize', budget: kb(15, 25, 60), use: ['list'] },
      {
        name: 'full',
        width: 1080,
        height: 1920,
        derive: 'resize',
        budget: kb(200, 300, 700),
        use: ['detail', 'equipped'],
      },
    ],
    renderedByClient: true,
    minAppVersion: '0.1.0',
  },
  vs_banner: {
    type: 'vs_banner',
    master: { width: 1200, height: 480, alpha: true },
    variants: [
      { name: 'thumb', width: 400, height: 160, derive: 'resize', budget: kb(15, 25, 60), use: ['list'] },
      {
        name: 'full',
        width: 1200,
        height: 480,
        derive: 'resize',
        budget: kb(80, 150, 400),
        use: ['detail', 'equipped'],
      },
    ],
    renderedByClient: true,
    minAppVersion: '0.1.0',
  },
  answer_effect: {
    type: 'answer_effect',
    master: { width: 512, height: 512, alpha: true },
    variants: [
      // worn too: the app plays an effect only with a still picture at hand for reduced motion
      square('static', 256, kb(10, 20, 50), ['list', 'equipped']),
      {
        name: 'sprite',
        width: 1024,
        height: 768,
        derive: 'exact',
        from: 'sprite',
        budget: kb(200, 500, 900),
        use: ['detail', 'equipped'],
      },
    ],
    extraSources: 'sprite',
    renderedByClient: true,
    minAppVersion: '0.1.0',
  },
  victory_animation: {
    type: 'victory_animation',
    master: { width: 768, height: 768, alpha: true },
    variants: [
      // worn too: the app plays an effect only with a still picture at hand for reduced motion
      square('static', 384, kb(15, 30, 60), ['list', 'equipped']),
      {
        name: 'sprite',
        width: 1536,
        height: 1536,
        derive: 'exact',
        from: 'sprite',
        budget: kb(300, 500, 900),
        use: ['detail', 'equipped'],
      },
    ],
    extraSources: 'sprite',
    renderedByClient: true,
    minAppVersion: '0.1.0',
  },
  tug_pet: {
    type: 'tug_pet',
    master: { width: 512, height: 512, alpha: true },
    variants: [
      square('static', 256, kb(10, 20, 50), ['list']),
      {
        name: 'sprite',
        width: 2304,
        height: 288,
        derive: 'exact',
        from: 'sprite',
        budget: kb(80, 150, 300),
        use: ['detail', 'equipped', 'match'],
      },
    ],
    extraSources: 'sprite',
    renderedByClient: true,
    minAppVersion: '0.1.0',
  },
  bundle: {
    type: 'bundle',
    master: { width: 1024, height: 1024, alpha: true },
    variants: [square('thumb', 256, kb(20, 30, 80), ['list']), square('full', 1024, kb(100, 150, 400), ['detail'])],
    renderedByClient: true,
    minAppVersion: '0.1.0',
  },
};

/** Render parameter defaults per type; the API validates the full shape (registry.ts). */
export const COSMETIC_RENDER_DEFAULTS: Record<CosmeticType, Record<string, unknown>> = {
  avatar: {},
  frame: { holeRadiusRatio: 0.390625 },
  nameplate: { nineSlice: { left: 280, right: 160, tile: 8, height: 240, nameX: 296, nameColour: '#F8FAFC' } },
  title: {},
  emote_pack: { stickers: [] },
  profile_background: { safeArea: { top: 0.08, bottom: 0.12, left: 0.05, right: 0.05 } },
  battle_background: {
    safeArea: { top: 0.08, bottom: 0.12, left: 0.05, right: 0.05 },
    quietBandY: { from: 0.3, to: 0.7 },
  },
  vs_banner: {
    avatarSlots: [
      { x: 0.2, y: 0.5, size: 0.6 },
      { x: 0.8, y: 0.5, size: 0.6 },
    ],
  },
  answer_effect: { animation: { frames: 12, frameSize: 256, grid: { cols: 4, rows: 3 }, fps: 24, durationMs: 500 } },
  victory_animation: {
    animation: { frames: 16, frameSize: 384, grid: { cols: 4, rows: 4 }, fps: 20, durationMs: 800, skippable: true },
  },
  // eight poses facing right; `rope` is where the rope leaves each pose, as shares of the frame
  tug_pet: { rope: Array.from({ length: 8 }, () => ({ x: 1, y: 0.5 })) },
  bundle: {},
};

/** The only host a client accepts cosmetic art from (ADR 0029); the config base URL must use it too. */
export const COSMETIC_CDN_HOSTS = ['quizman-cdn.codegi.org'] as const;
export const COSMETIC_DEFAULT_CDN = 'https://quizman-cdn.codegi.org';
