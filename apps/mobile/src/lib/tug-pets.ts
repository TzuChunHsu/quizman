/**
 * Tug-of-war animals (cosmetic type `tug_pet`). Every animal is one strip of eight poses facing right. No pose holds a
 * piece of the rope between the animals: the grip point says where the mouth or paws hold it, and the app draws one
 * rope from grip to grip, behind both animals. tools/cosmetics/tug_sprite.py prepares the art and prints the points.
 * The corgi everyone starts with wears a blue tie on the rival's side. The other animals ship with the app too
 * (tug-pets-art.ts); art published from the CMS replaces them without a store release.
 */
import { pickArt, renderOf, type EquipmentArt } from './cosmetics.logic';
import { PET_ART } from './tug-pets-art';

export const TUG_ROPE = require('../../assets/battle/tug/rope.webp') as number;
/** the rope strip against the pose it is cut from, as shares of one pose */
export const ROPE_STRIP = { height: 29 / 512, width: 1260 / 512 };

/** the bow tied on the rope's middle; its knot is centred at 40/320 of the height */
export const TUG_RIBBON = require('../../assets/battle/tug/ribbon.webp') as number;
/** six frames of a puff of dust in one row, standing on 236/256 */
export const TUG_DUST = require('../../assets/battle/tug/dust.webp') as number;
/** painted grounds, 1400x420 with the floor line at 74% */
const PITS = [
  require('../../assets/battle/tug/pit-night.webp') as number,
  require('../../assets/battle/tug/pit-market.webp') as number,
  require('../../assets/battle/tug/pit-dojo.webp') as number,
];
/** The ground of a match: the same one for both players and for the whole match. */
export function tugPit(matchKey: string): number {
  let n = 0;
  for (const c of matchKey) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return PITS[n % PITS.length]!;
}

const CORGI = require('../../assets/battle/tug/corgi.webp') as number;
const CORGI_RIVAL = require('../../assets/battle/tug/rival.webp') as number;
/** the corgi at ease, for tiles and the wardrobe: animals hold the rope only in a match (Owner 2026-12-23) */
export const PET_STILL_CORGI = require('../../assets/ui/corgi/classic-ready.webp') as number;

export type GripPoint = { x: number; y: number };
const CORGI_GRIP: readonly GripPoint[] = [
  { x: 0.746, y: 0.5 },
  { x: 0.777, y: 0.67 },
  { x: 0.768, y: 0.562 },
  { x: 0.766, y: 0.479 },
  { x: 0.775, y: 0.482 },
  { x: 0.779, y: 0.584 },
  { x: 0.742, y: 0.5 },
  { x: 0.746, y: 0.5 },
];

export interface TugPet {
  source: number | { uri: string; cacheKey: string };
  grip: readonly GripPoint[];
  /** a cat stays seated: the two poses that lift it onto its hind legs give way to sitting ones */
  seated?: boolean;
}

/** The pose an animal really takes (Owner 2026-12-22: cats sit, they never stand up). */
export const petPose = (pet: TugPet, pose: number) => (pet.seated ? ([0, 1, 1, 3, 4, 1, 0, 7][pose] ?? 0) : pose);

/** The strip and grip points of the animal a player wears; the corgi when they wear none or its art is missing. */
export function tugPet(outfit: EquipmentArt | undefined, rival = false): TugPet {
  const slot = outfit?.tug_pet;
  const art = pickArt('tug_pet', 'match', slot?.art, outfit?.cdn);
  const own = PET_ART[slot?.assetId ?? ''];
  const seated = /^tug_pet-(cat-|leopard-cat$)/.test(slot?.assetId ?? '');
  if (!art && own) return { source: own.strip, grip: own.grip.map(([x, y]) => ({ x, y })), seated };
  if (!art) return { source: rival ? CORGI_RIVAL : CORGI, grip: CORGI_GRIP };
  return {
    source: { uri: art.uri, cacheKey: art.uri },
    grip: renderOf('tug_pet', slot?.art).rope as GripPoint[],
    seated,
  };
}
