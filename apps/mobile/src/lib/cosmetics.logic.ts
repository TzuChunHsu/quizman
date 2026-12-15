export type ArtType = 'avatar' | 'frame' | 'nameplate';

export interface EquipmentArt {
  avatar?: { assetId: string; name: string };
  frame?: { assetId: string; name: string };
  nameplate?: { assetId: string; name: string };
  title?: { assetId: string; name: string };
  home_theme?: { assetId: string; name: string };
}

export const FRAME_OPENING = 0.78125;

export function cosmeticUrl(root: string | undefined, type: ArtType, id: string | undefined, full = false) {
  if (!root || !id || !new RegExp(`^${type}-[a-z0-9_-]{1,60}$`).test(id)) return null;
  try {
    const base = new URL(root);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) return null;
    // The configured root identifies one immutable package. A later package uses a different root.
    const variant = type === 'nameplate' ? (full ? 'full.png' : 'preview_short.webp') : 'thumb.webp';
    return `${base.toString().replace(/\/$/, '')}/${type}/${id}.${variant}`;
  } catch {
    return null;
  }
}

export function isArtType(type: string): type is ArtType {
  return type === 'avatar' || type === 'frame' || type === 'nameplate';
}
