/**
 * Drawing the cosmetic types beyond avatar, frame, nameplate and title (operations-ready §5). Pure; unit-tested in
 * cosmetic-scenes.test.ts. Everything is drawn on the player's own screens from what they have equipped:
 *
 * - profile_background behind the profile header, battle_background behind solo runs and matches, vs_banner on the
 *   match intro: a picture, darkened under text, and nothing at all when there is no art (the plain screen stays);
 * - answer_effect on a correct answer and victory_animation on a win: a sprite sheet stepped frame by frame, or its
 *   static picture when the player or the system asks for reduced motion;
 * - emote_pack: the pack's sticker pictures in the emote picker, by the standard emote ids it lists.
 *
 * URLs come only from pickArt / artUrl, so only content-addressed files on the allowlisted CDN are ever loaded.
 */
import { COSMETIC_RENDER_DEFAULTS, type CosmeticType } from './cosmetic-registry';
import { artUrl, pickArt, renderOf, type CosmeticArt, type EquippedSlot } from './cosmetics.logic';

export type SceneType = 'profile_background' | 'battle_background' | 'vs_banner';
export type SpriteType = 'answer_effect' | 'victory_animation';

/** The equipped picture of a background or banner, or null to keep the plain screen. */
export function sceneUri(
  type: SceneType,
  slot: EquippedSlot | undefined,
  cdn: string | undefined | null,
): string | null {
  return pickArt(type, 'equipped', slot?.art, cdn)?.uri ?? null;
}

export interface SafeArea {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

const clamp01 = (n: unknown, d: number) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(0.45, Math.max(0, n)) : d;

/** Insets (as fractions of the picture) where text may sit; bad values fall back to the registry defaults. */
export function safeAreaOf(type: 'profile_background' | 'battle_background', art?: CosmeticArt): SafeArea {
  const d = COSMETIC_RENDER_DEFAULTS[type].safeArea as SafeArea;
  const s = (renderOf(type, art).safeArea ?? {}) as Partial<SafeArea>;
  return {
    top: clamp01(s.top, d.top),
    bottom: clamp01(s.bottom, d.bottom),
    left: clamp01(s.left, d.left),
    right: clamp01(s.right, d.right),
  };
}

export interface SpriteSpec {
  sheet: string;
  still: string;
  columns: number;
  rows: number;
  frames: number;
  fps: number;
  durationMs: number;
}

const int = (n: unknown, lo: number, hi: number, d: number) =>
  typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi ? n : d;

/**
 * The equipped effect as a sprite, or null (then the screen keeps its built-in effect). Both the sheet and the static
 * picture must be present, so reduced motion always has something still to show.
 */
export function spriteOf(
  type: SpriteType,
  slot: EquippedSlot | undefined,
  cdn: string | undefined | null,
): SpriteSpec | null {
  const art = slot?.art;
  if (!art) return null;
  const sheet = artUrl(cdn, art.f.sprite);
  const still = artUrl(cdn, art.f.static);
  if (!sheet || !still) return null;
  const d = COSMETIC_RENDER_DEFAULTS[type].animation as Record<string, unknown> & {
    grid: { cols: number; rows: number };
  };
  const a = (renderOf(type, art).animation ?? {}) as Record<string, unknown> & {
    grid?: { cols?: number; rows?: number };
  };
  const columns = int(a.grid?.cols, 1, 8, d.grid.cols);
  const rows = int(a.grid?.rows, 1, 8, d.grid.rows);
  const frames = Math.min(columns * rows, int(a.frames, 1, 64, d.frames as number));
  return {
    sheet,
    still,
    columns,
    rows,
    frames,
    fps: int(a.fps, 1, 60, d.fps as number),
    durationMs: int(a.durationMs, 100, 3000, d.durationMs as number),
  };
}

/** Where frame `n` sits in the sheet, as an offset in multiples of the frame size. */
export function frameOffset(n: number, columns: number): { col: number; row: number } {
  const i = Math.max(0, Math.floor(n));
  return { col: i % columns, row: Math.floor(i / columns) };
}

/** Frame to show `elapsedMs` after the start; `frames` means finished. */
export function frameAt(elapsedMs: number, spec: Pick<SpriteSpec, 'frames' | 'fps'>): number {
  return Math.min(spec.frames, Math.max(0, Math.floor((elapsedMs * spec.fps) / 1000)));
}

/** Sticker pictures of the equipped pack by emote id: `{ clap: uri }`. Ids the pack does not list are left out. */
export function packStickers(
  slot: EquippedSlot | undefined,
  cdn: string | undefined | null,
): Record<string, { uri: string; label: string }> {
  const art = slot?.art;
  if (!art) return {};
  const list = renderOf('emote_pack', art).stickers;
  const out: Record<string, { uri: string; label: string }> = {};
  if (!Array.isArray(list)) return out;
  for (const s of list as { id?: unknown; labelZh?: unknown }[]) {
    if (typeof s?.id !== 'string' || !/^[a-z0-9_]{1,24}$/.test(s.id)) continue;
    const uri = artUrl(cdn, art.f[`sticker_${s.id}_thumb`]) ?? artUrl(cdn, art.f[`sticker_${s.id}_full`]);
    if (uri) out[s.id] = { uri, label: typeof s.labelZh === 'string' ? s.labelZh : s.id };
  }
  return out;
}

/** The six places on the sticker tray, as the room sends them. */
export const STICKER_SLOTS = ['surprised', 'sweat', 'clap', 'respect', 'cheer', 'gg'] as const;
export type StickerSlot = (typeof STICKER_SLOTS)[number];

/**
 * A pack's six stickers on the six places of the tray. A sticker named like a place takes it; the others fill the free
 * places in the pack's own order, so everybody who bought the pack can send all of it, whatever its stickers are
 * called (they were called 「morning」 or 「boba」 and never showed up in a match).
 */
export function stickerTray(
  slot: EquippedSlot | undefined,
  cdn: string | undefined | null,
): Partial<Record<StickerSlot, { uri: string; label: string }>> {
  const pack = packStickers(slot, cdn);
  const out: Partial<Record<StickerSlot, { uri: string; label: string }>> = {};
  for (const place of STICKER_SLOTS) if (pack[place]) out[place] = pack[place];
  const rest = Object.keys(pack).filter((id) => !(STICKER_SLOTS as readonly string[]).includes(id));
  for (const place of STICKER_SLOTS) {
    if (out[place]) continue;
    const id = rest.shift();
    if (id) out[place] = pack[id];
  }
  return out;
}

/** The detail picture for the shop preview of any drawable type (the largest detail variant sent). */
export function previewUri(
  type: CosmeticType,
  art: CosmeticArt | undefined,
  cdn: string | undefined | null,
): string | null {
  return pickArt(type, 'detail', art, cdn)?.uri ?? pickArt(type, 'list', art, cdn)?.uri ?? null;
}
