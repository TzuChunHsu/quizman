/**
 * Cosmetic art bundled with the app (docs/COSMETIC_ASSETS.md §9). Only free default items belong here, so a new
 * player sees them before any download. Keyed by asset id, then variant name; the value is a `require()` of a file in
 * assets/cosmetics-default/, which must also be listed in assets/BUNDLED_MANIFEST.json (checked by a test).
 *
 * Empty today: the launch defaults draw with the icon and text fallbacks.
 */
export const BUNDLED_COSMETICS: Record<string, Record<string, number>> = {};

export function bundledArt(
  assetId: string | undefined,
  variants: string[],
  table: Record<string, Record<string, number>> = BUNDLED_COSMETICS,
): number | null {
  if (!assetId) return null;
  const files = table[assetId];
  if (!files) return null;
  for (const v of variants) if (files[v] !== undefined) return files[v]!;
  return null;
}
