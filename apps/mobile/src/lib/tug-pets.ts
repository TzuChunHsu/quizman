/**
 * Tug-of-war animals (cosmetic type `tug_pet`). Every animal is one strip of eight poses facing right, 512×512 each
 * (shipped at 288), and the rope leaves each pose at a known point, so the strip between the two animals always meets
 * both mouths (or paws). The corgi everyone starts with and its coats ship with the app; others come from the CDN.
 */
import { pickArt, renderOf, type EquipmentArt } from './cosmetics.logic';

export const TUG_ROPE = require('../../assets/battle/tug/rope.webp') as number;
/** the rope strip against the pose it is cut from, as shares of one pose */
export const ROPE_STRIP = { height: 29 / 512, width: 630 / 512 };

const CORGI = require('../../assets/battle/tug/corgi.webp') as number;
const COATS: Record<string, number> = {
  'tug_pet-coat-ink': require('../../assets/battle/tug/coat-ink.webp'),
  'tug_pet-coat-cocoa': require('../../assets/battle/tug/coat-cocoa.webp'),
  'tug_pet-coat-slate': require('../../assets/battle/tug/coat-slate.webp'),
  'tug_pet-coat-cream': require('../../assets/battle/tug/coat-cream.webp'),
  'tug_pet-coat-sakura': require('../../assets/battle/tug/coat-sakura.webp'),
  'tug_pet-coat-night': require('../../assets/battle/tug/coat-night.webp'),
};

/** one still pose per bundled animal, for tiles */
export const PET_STILL_CORGI = require('../../assets/battle/tug/corgi-still.webp') as number;

export type RopePoint = { x: number; y: number };
const CORGI_ROPE: readonly RopePoint[] = [
  [474, 257],
  [468, 344],
  [455, 289],
  [471, 246],
  [476, 248],
  [466, 301],
  [470, 257],
  [472, 257],
].map(([x, y]) => ({ x: x! / 512, y: y! / 512 }));

export interface TugPet {
  source: number | { uri: string; cacheKey: string };
  rope: readonly RopePoint[];
}

/** The strip and rope points of the animal a player wears; the corgi when they wear none or its art is missing. */
export function tugPet(outfit: EquipmentArt | undefined): TugPet {
  const slot = outfit?.tug_pet;
  const coat = slot && COATS[slot.assetId];
  if (coat) return { source: coat, rope: CORGI_ROPE };
  const art = pickArt('tug_pet', 'match', slot?.art, outfit?.cdn);
  if (!art) return { source: CORGI, rope: CORGI_ROPE };
  const rope = renderOf('tug_pet', slot?.art).rope as RopePoint[];
  return { source: { uri: art.uri, cacheKey: art.uri }, rope };
}
