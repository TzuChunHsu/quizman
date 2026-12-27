/**
 * Cosmetic art resolution (ADR 0029, docs/COSMETIC_ASSETS.md §6, task ASSET-12). Pure functions, tested in
 * cosmetics.test.ts.
 *
 * Order for every picture: a file bundled with the app (default items only, cosmetics-bundled.ts) → the server's
 * content-addressed art → the icon or text fallback the screen already draws. The server sends the CDN base once per
 * response and only hashes per item; a URL is built only when the base is https on an allowlisted host and the hash is
 * 64 hex characters, so a published config value cannot point the app anywhere else.
 */
import {
  COSMETIC_CDN_HOSTS,
  COSMETIC_RENDER_DEFAULTS,
  COSMETIC_TYPE_DATA,
  type CosmeticType,
} from './cosmetic-registry';

export type ArtUse = 'list' | 'detail' | 'equipped' | 'match';

/** Mirror of packages/shared CosmeticArtZ: an asset version id, variant → sha256, and render parameters if sent. */
export interface CosmeticArt {
  av: string;
  f: Record<string, string>;
  render?: Record<string, unknown>;
}

export interface EquippedSlot {
  itemId?: string;
  assetId: string;
  name: string;
  art?: CosmeticArt;
}

export interface EquipmentArt {
  avatar?: EquippedSlot;
  frame?: EquippedSlot;
  nameplate?: EquippedSlot;
  title?: EquippedSlot;
  /** operations-ready §5: drawn on the player's own screens */
  emote_pack?: EquippedSlot;
  profile_background?: EquippedSlot;
  battle_background?: EquippedSlot;
  vs_banner?: EquippedSlot;
  answer_effect?: EquippedSlot;
  victory_animation?: EquippedSlot;
  /** the animal on this player's end of the rope (tug-pets.ts) */
  tug_pet?: EquippedSlot;
  /** CDN base, present when any slot carries art */
  cdn?: string;
}

/** Types the app draws a picture for; the rest keep their icon fallback (registry renderedByClient). */
export type ArtType = CosmeticType;

export function isArtType(type: string): type is ArtType {
  return Object.hasOwn(COSMETIC_TYPE_DATA, type) && COSMETIC_TYPE_DATA[type as CosmeticType].renderedByClient;
}

const SHA = /^[a-f0-9]{64}$/;

/**
 * Local development only: the art folder the local API serves (scripts/start-dev.ps1 sets EXPO_PUBLIC_DEV_COSMETIC_CDN).
 * Debug builds accept exactly this base as well; release builds never read it, so the allowlist below still holds.
 */
const DEV_COSMETIC_CDN: string | null =
  typeof __DEV__ !== 'undefined' && __DEV__ && process.env.EXPO_PUBLIC_DEV_COSMETIC_CDN
    ? process.env.EXPO_PUBLIC_DEV_COSMETIC_CDN.replace(/\/+$/, '')
    : null;

/** Exact match against a configured development base (exported for tests). */
export function devArtBase(cdn: string, dev: string | null = DEV_COSMETIC_CDN): string | null {
  return dev && cdn.replace(/\/+$/, '') === dev ? dev : null;
}

/** The CDN base without a trailing slash, or null unless it is https on an allowlisted host with nothing extra. */
export function artBase(cdn: string | undefined | null): string | null {
  if (!cdn) return null;
  const dev = devArtBase(cdn);
  if (dev) return dev;
  try {
    const u = new URL(cdn);
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || u.port) return null;
    if (!(COSMETIC_CDN_HOSTS as readonly string[]).includes(u.hostname)) return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

export function artUrl(cdn: string | undefined | null, sha: string | undefined): string | null {
  const base = artBase(cdn);
  return base && sha && SHA.test(sha) ? `${base}/${sha}.webp` : null;
}

type Variant = { name: string; width: number; height: number; use: readonly string[] };

/** Registry variants of a type for one use, largest first (a sharper picture when several are sent). */
export function variantsFor(type: CosmeticType, use: ArtUse): Variant[] {
  return (COSMETIC_TYPE_DATA[type].variants as readonly Variant[])
    .filter((v) => v.use.includes(use))
    .sort((a, b) => b.width * b.height - a.width * a.height);
}

/**
 * The URL of the best variant the art carries for this use, or null. `prefer` picks a named variant first (for
 * example the small icon in a 40-point slot). Unknown variant names in the art are ignored.
 */
export function pickArt(
  type: CosmeticType,
  use: ArtUse,
  art: CosmeticArt | undefined,
  cdn: string | undefined | null,
  prefer?: string,
): { variant: string; uri: string } | null {
  if (!art?.f) return null;
  const names = variantsFor(type, use).map((v) => v.name);
  const order = prefer && names.includes(prefer) ? [prefer, ...names.filter((n) => n !== prefer)] : names;
  for (const name of order) {
    const uri = artUrl(cdn, art.f[name]);
    if (uri) return { variant: name, uri };
  }
  return null;
}

/** Render parameters: the registry defaults with the version's own values on top. */
export function renderOf(type: CosmeticType, art?: CosmeticArt): Record<string, unknown> {
  return { ...COSMETIC_RENDER_DEFAULTS[type], ...(art?.render ?? {}) };
}

/** Fraction of the frame's width the avatar fills (the hole is a circle of this diameter). */
export function frameOpening(art?: CosmeticArt): number {
  const r = Number(renderOf('frame', art).holeRadiusRatio);
  return Number.isFinite(r) && r > 0 && r < 0.5 ? r * 2 : 0.78125;
}

export interface NineSlice {
  left: number;
  right: number;
  tile: number;
  height: number;
  nameX: number;
  nameColour: string;
}

export function nineSliceOf(art?: CosmeticArt): NineSlice {
  const d = COSMETIC_RENDER_DEFAULTS.nameplate.nineSlice as NineSlice;
  const r = (renderOf('nameplate', art).nineSlice ?? {}) as Partial<NineSlice>;
  const num = (v: unknown, f: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : f);
  return {
    left: num(r.left, d.left),
    right: num(r.right, d.right),
    tile: num(r.tile, d.tile),
    height: num(r.height, d.height) || d.height,
    nameX: num(r.nameX, d.nameX),
    nameColour:
      typeof r.nameColour === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.nameColour) ? r.nameColour : d.nameColour,
  };
}

/**
 * Which part of a 1200x240 nameplate a tag shows. The plates are painted with a dark left third for the name and the
 * scene on the right, centred near x = 870, and the art runs to all four edges. The window takes the tag's own shape and
 * puts the scene two thirds of the way along, or at `at`.
 */
const PLATE = { left: 0, right: 1200, top: 0, bottom: 240, focus: 870 } as const;
export function plateWindow(width: number, height: number, at = 0.66, trimY = 0) {
  const ratio = width / Math.max(1, height);
  const inset = (PLATE.bottom - PLATE.top) * Math.max(0, Math.min(0.4, trimY));
  const top = PLATE.top + inset;
  const bottom = PLATE.bottom - inset;
  const w = Math.min(PLATE.right - PLATE.left, (bottom - top) * ratio);
  const h = w / ratio;
  const x = Math.max(PLATE.left, Math.min(PLATE.right - w, PLATE.focus - w * at));
  const y = top + (bottom - top - h) / 2;
  const scale = width / w;
  return { left: -x * scale, top: -y * scale, width: 1200 * scale, height: 240 * scale };
}

/** The three nameplate slices scaled to one height, or null when any is missing (then the plain plate is drawn). */
export function nameplateSlices(art: CosmeticArt | undefined, cdn: string | undefined | null, height: number) {
  if (!art?.f) return null;
  const left = artUrl(cdn, art.f.slice_left);
  const mid = artUrl(cdn, art.f.slice_mid);
  const right = artUrl(cdn, art.f.slice_right);
  if (!left || !mid || !right) return null;
  const s = nineSliceOf(art);
  const k = height / s.height;
  return {
    left,
    mid,
    right,
    leftWidth: s.left * k,
    rightWidth: s.right * k,
    nameX: s.nameX * k,
    colour: s.nameColour,
  };
}

// --------------------------------------------------------------------------------------------------- download policy
// §6.3. The app cannot tell Wi-Fi from mobile data without a new dependency (expo-network, not added), so every
// connection counts as metered: nothing is fetched ahead unless the player turns on 「在行動網路下預先載入」, the
// published config allows it, and the low-data switch is off. On-demand loads (a row on screen, a tapped item) always
// happen; the disk cache is best effort.

export interface PrefetchInputs {
  /** cosmetics.prefetchNextPage from the server response */
  serverAllows: boolean;
  prefetchArt?: boolean;
  lowDataMode?: boolean;
}

export function mayPrefetch(p: PrefetchInputs): boolean {
  return p.serverAllows && p.prefetchArt === true && p.lowDataMode !== true;
}

/** Launch: at most the equipped variants of what is worn, and only when prefetching is allowed. */
export const MAX_EQUIPPED_PREFETCH = 6;

export function equippedPrefetchUrls(e: EquipmentArt | undefined): string[] {
  if (!e) return [];
  const out: string[] = [];
  for (const slot of ['avatar', 'frame', 'nameplate', 'title'] as const) {
    const s = e[slot];
    if (!s?.art) continue;
    for (const v of variantsFor(slot, 'equipped')) {
      const uri = artUrl(e.cdn, s.art.f[v.name]);
      if (uri && !out.includes(uri)) out.push(uri);
    }
  }
  return out.slice(0, MAX_EQUIPPED_PREFETCH);
}

/** The next shop page: list pictures only, one per item. */
export function listPrefetchUrls(
  items: { type: string; art?: CosmeticArt }[],
  cdn: string | undefined | null,
): string[] {
  const out: string[] = [];
  for (const i of items) {
    if (!isArtType(i.type)) continue;
    const p = pickArt(i.type, 'list', i.art, cdn);
    if (p && !out.includes(p.uri)) out.push(p.uri);
  }
  return out;
}

// ---------------------------------------------------------------- opponent cosmetic sync (flags.opponentCosmetics)

/** Slots a room shows for other players; mirror of packages/shared LOOK_SLOTS. */
export const LOOK_SLOTS = [
  'avatar',
  'frame',
  'nameplate',
  'title',
  'emote_pack',
  'tug_pet',
  'victory_animation',
  'answer_effect',
] as const;
export type LookSlot = (typeof LOOK_SLOTS)[number];
/** Item ids per slot as the room's LOBBY view sends them (only while the server flag is on). */
export type PlayerLooks = Partial<Record<LookSlot, string>>;

export interface LookItem {
  type: string;
  name: string;
  assetId: string;
  art?: CosmeticArt;
}

/** Answer of GET /v1/cosmetics/looks. */
export interface LooksResponse {
  items: Record<string, LookItem>;
  cdn?: string;
}

const LOOK_ITEM = /^[a-z0-9_-]{1,64}$/;

/** Item ids worn by the other players, sorted and unique, so the query key stays stable while nobody changes. */
export function lookItemIds(players: readonly { userId: string; looks?: PlayerLooks }[], meId?: string): string[] {
  const ids = new Set<string>();
  // Walk the slots first, keeping every player's identity ahead of optional extras. Twelve seats can have
  // 66 distinct IDs even without animations; the server accepts 64 in one request.
  for (const slot of LOOK_SLOTS) {
    if ((slot === 'victory_animation' || slot === 'answer_effect') && players.length > 2) continue;
    for (const p of players) {
      if (p.userId === meId || !p.looks || ids.size >= 64) continue;
      const id = p.looks[slot];
      if (typeof id === 'string' && LOOK_ITEM.test(id)) ids.add(id);
    }
  }
  return [...ids].sort();
}

/**
 * Each other player's outfit, built only from items the server resolved with a matching type, so a stale or odd id
 * draws nothing and the screen keeps its plain look. The player's own outfit still comes from /v1/me/equipment.
 */
export function outfitsFromLooks(
  players: readonly { userId: string; looks?: PlayerLooks }[],
  res: LooksResponse | undefined,
  meId?: string,
): Map<string, EquipmentArt> {
  const out = new Map<string, EquipmentArt>();
  if (!res) return out;
  for (const p of players) {
    if (p.userId === meId || !p.looks) continue;
    const outfit: EquipmentArt = {};
    for (const slot of LOOK_SLOTS) {
      // Only head-to-head play shows other players' animated effects; keep larger-room look requests bounded.
      if ((slot === 'victory_animation' || slot === 'answer_effect') && players.length > 2) continue;
      const id = p.looks[slot];
      const item = id ? res.items[id] : undefined;
      if (!id || !item || item.type !== slot) continue;
      outfit[slot] = { itemId: id, assetId: item.assetId, name: item.name, ...(item.art ? { art: item.art } : {}) };
    }
    if (Object.keys(outfit).length) out.set(p.userId, res.cdn ? { ...outfit, cdn: res.cdn } : outfit);
  }
  return out;
}
