/**
 * Cosmetic type registry (ASSET-01). Data in ./registry-data.ts; this file adds the render parameter schemas and the
 * helpers the API, the config resolver and the import tool use.
 */
import { z } from 'zod';
import {
  COSMETIC_CDN_HOSTS,
  COSMETIC_RENDER_DEFAULTS,
  COSMETIC_TYPE_DATA,
  COSMETIC_TYPES,
  type CosmeticType,
  type CosmeticTypeData,
  type VariantData,
  type VariantUse,
} from './registry-data';

export * from './registry-data';

const ratio = z.number().min(0).max(1);
const SafeAreaZ = z.strictObject({ top: ratio, bottom: ratio, left: ratio, right: ratio });
const AnimationZ = z.strictObject({
  frames: z.number().int().min(1).max(64),
  frameSize: z.number().int().min(16).max(1024),
  grid: z.strictObject({ cols: z.number().int().min(1).max(16), rows: z.number().int().min(1).max(16) }),
  fps: z.number().int().min(1).max(60),
  durationMs: z.number().int().min(100).max(10_000),
});

export const COSMETIC_RENDER_SCHEMAS: Record<CosmeticType, z.ZodType<Record<string, unknown>>> = {
  avatar: z.strictObject({}),
  frame: z.strictObject({ holeRadiusRatio: z.number().min(0.2).max(0.49) }),
  nameplate: z.strictObject({
    nineSlice: z.strictObject({
      left: z.number().int().min(1).max(1200),
      right: z.number().int().min(1).max(1200),
      tile: z.number().int().min(1).max(64),
      height: z.number().int().min(16).max(480),
      nameX: z.number().int().min(0).max(1200),
      nameColour: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    }),
  }),
  title: z.strictObject({}),
  emote_pack: z.strictObject({
    stickers: z
      .array(z.strictObject({ id: z.string().regex(/^[a-z0-9_]{1,24}$/), labelZh: z.string().min(1).max(12) }))
      .max(24),
  }),
  profile_background: z.strictObject({ safeArea: SafeAreaZ }),
  battle_background: z.strictObject({
    safeArea: SafeAreaZ,
    quietBandY: z.strictObject({ from: ratio, to: ratio }).refine((b) => b.from < b.to, 'quietBandY.from < to'),
  }),
  vs_banner: z.strictObject({
    avatarSlots: z.array(z.strictObject({ x: ratio, y: ratio, size: ratio })).length(2),
  }),
  answer_effect: z.strictObject({ animation: AnimationZ }),
  victory_animation: z.strictObject({ animation: AnimationZ.extend({ skippable: z.boolean() }) }),
  tug_pet: z.strictObject({ rope: z.array(z.strictObject({ x: ratio, y: ratio })).length(8) }),
  bundle: z.strictObject({}),
};

export const CosmeticTypeZ = z.enum(COSMETIC_TYPES);

export function isCosmeticType(t: string): t is CosmeticType {
  return (COSMETIC_TYPES as readonly string[]).includes(t);
}

export function cosmeticSpec(type: CosmeticType): CosmeticTypeData {
  return COSMETIC_TYPE_DATA[type];
}

/** The spec of one file name in an asset version's files: a base variant, or an emote sticker `sticker_<id>_<name>`. */
export function variantSpec(type: CosmeticType, file: string): VariantData | null {
  const spec = COSMETIC_TYPE_DATA[type];
  const base = spec.variants.find((v) => v.name === file);
  if (base) return base;
  const m = /^sticker_([a-z0-9_]{1,24})_(thumb|full)$/.exec(file);
  if (m && spec.stickerVariants) return spec.stickerVariants.find((v) => v.name === m[2]) ?? null;
  return null;
}

/** Variant names a payload with this use carries for a type. */
export function variantsFor(type: CosmeticType, uses: readonly VariantUse[]): string[] {
  return COSMETIC_TYPE_DATA[type].variants.filter((v) => v.use.some((u) => uses.includes(u))).map((v) => v.name);
}

/**
 * Render parameters with the registry defaults filled in (shallow: a key given replaces the default). Returns the
 * problems instead of throwing so the CMS can show them.
 */
export function resolveRender(
  type: CosmeticType,
  render: unknown,
): { ok: true; render: Record<string, unknown> } | { ok: false; problems: string[] } {
  if (render !== undefined && render !== null && (typeof render !== 'object' || Array.isArray(render)))
    return { ok: false, problems: ['render must be an object'] };
  const merged = { ...COSMETIC_RENDER_DEFAULTS[type], ...((render as Record<string, unknown> | null) ?? {}) };
  const r = COSMETIC_RENDER_SCHEMAS[type].safeParse(merged);
  return r.success
    ? { ok: true, render: r.data }
    : { ok: false, problems: r.error.issues.map((i) => `render.${i.path.join('.')}: ${i.message}`) };
}

export type CosmeticBudgetOverrides = Record<string, Record<string, { targetBytes: number; warnBytes: number }>>;

/** Default `cosmetics.budgets`: every type and base variant with its registry target and warning. */
export function defaultCosmeticBudgets(): CosmeticBudgetOverrides {
  const out: CosmeticBudgetOverrides = {};
  for (const t of COSMETIC_TYPES) {
    out[t] = {};
    for (const v of COSMETIC_TYPE_DATA[t].variants)
      out[t][v.name] = { targetBytes: v.budget.targetBytes, warnBytes: v.budget.warnBytes };
  }
  return out;
}

/** `cosmetics.budgets` problems: unknown type or variant, or target > warn > hard limit. */
export function cosmeticBudgetProblems(budgets: CosmeticBudgetOverrides): string[] {
  const problems: string[] = [];
  for (const [type, variants] of Object.entries(budgets)) {
    if (!isCosmeticType(type)) {
      problems.push(`cosmetics.budgets.${type}: unknown cosmetic type`);
      continue;
    }
    for (const [name, b] of Object.entries(variants)) {
      const spec = COSMETIC_TYPE_DATA[type].variants.find((v) => v.name === name);
      if (!spec) {
        problems.push(`cosmetics.budgets.${type}.${name}: unknown variant`);
        continue;
      }
      if (b.targetBytes > b.warnBytes)
        problems.push(`cosmetics.budgets.${type}.${name}: targetBytes must not exceed warnBytes`);
      if (b.warnBytes > spec.budget.maxBytes)
        problems.push(
          `cosmetics.budgets.${type}.${name}: warnBytes must not exceed the hard limit ${spec.budget.maxBytes}`,
        );
    }
  }
  return problems;
}

/** Effective target and warning for one variant: the config value, else the registry default. */
export function variantBudget(type: CosmeticType, variant: string, budgets?: CosmeticBudgetOverrides) {
  const spec = variantSpec(type, variant);
  if (!spec) return null;
  const base = /^sticker_/.test(variant) ? null : budgets?.[type]?.[variant];
  return {
    targetBytes: base?.targetBytes ?? spec.budget.targetBytes,
    warnBytes: base?.warnBytes ?? spec.budget.warnBytes,
    maxBytes: spec.budget.maxBytes,
  };
}

/** A CDN base the app would accept: https, an allowlisted host, no path, credentials, query or fragment. */
export function isAllowedCosmeticCdn(base: string): boolean {
  try {
    const u = new URL(base);
    return (
      u.protocol === 'https:' &&
      (COSMETIC_CDN_HOSTS as readonly string[]).includes(u.hostname) &&
      !u.port &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      (u.pathname === '/' || u.pathname === '')
    );
  } catch {
    return false;
  }
}
