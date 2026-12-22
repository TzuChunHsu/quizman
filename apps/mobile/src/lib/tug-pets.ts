/**
 * Tug-of-war animals (cosmetic type `tug_pet`). Every animal is one strip of eight poses facing right. No pose holds a
 * piece of the rope between the animals: the grip point says where the mouth or paws hold it, and the app draws one
 * rope from grip to grip, behind both animals. tools/cosmetics/tug_sprite.py prepares the art and prints the points.
 * The corgi ships with the app (a blue tie on the rival's side); every other animal comes from the CDN.
 */
import { pickArt, renderOf, type EquipmentArt } from './cosmetics.logic';

export const TUG_ROPE = require('../../assets/battle/tug/rope.webp') as number;
/** the rope strip against the pose it is cut from, as shares of one pose */
export const ROPE_STRIP = { height: 29 / 512, width: 1260 / 512 };

const CORGI = require('../../assets/battle/tug/corgi.webp') as number;
const CORGI_RIVAL = require('../../assets/battle/tug/rival.webp') as number;
/** one still pose, for tiles */
export const PET_STILL_CORGI = require('../../assets/battle/tug/corgi-still.webp') as number;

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
}

/** The strip and grip points of the animal a player wears; the corgi when they wear none or its art is missing. */
export function tugPet(outfit: EquipmentArt | undefined, rival = false): TugPet {
  const slot = outfit?.tug_pet;
  const art = pickArt('tug_pet', 'match', slot?.art, outfit?.cdn);
  if (!art) return { source: rival ? CORGI_RIVAL : CORGI, grip: CORGI_GRIP };
  return { source: { uri: art.uri, cacheKey: art.uri }, grip: renderOf('tug_pet', slot?.art).rope as GripPoint[] };
}
