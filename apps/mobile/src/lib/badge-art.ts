/** The pictures of the achievement badges: a frame that gets richer with difficulty, and the emblem of what was done. */
import { emblemOf, type Emblem } from './badge.logic';
import type { AchievementView } from './record.logic';

export const BADGE_FRAME: Record<AchievementView['rarity'], number> = {
  common: require('../../assets/badges/frame-common.webp') as number,
  rare: require('../../assets/badges/frame-rare.webp') as number,
  epic: require('../../assets/badges/frame-epic.webp') as number,
  legendary: require('../../assets/badges/frame-legendary.webp') as number,
};
/** twelve steps of a light sweeping over the face, in one row */
export const BADGE_SHINE = require('../../assets/badges/shine.webp') as number;
export const CLUB_BADGE = require('../../assets/badges/club.webp') as number;

const EMBLEM: Record<Emblem, number> = {
  breaker: require('../../assets/badges/emblem-breaker.webp') as number,
  chain: require('../../assets/badges/emblem-chain.webp') as number,
  chest: require('../../assets/badges/emblem-chest.webp') as number,
  classic: require('../../assets/badges/emblem-classic.webp') as number,
  'classic-right': require('../../assets/badges/emblem-classic-right.webp') as number,
  climb: require('../../assets/badges/emblem-climb.webp') as number,
  days: require('../../assets/badges/emblem-days.webp') as number,
  first: require('../../assets/badges/emblem-first.webp') as number,
  garden: require('../../assets/badges/emblem-garden.webp') as number,
  'garden-win': require('../../assets/badges/emblem-garden-win.webp') as number,
  'garden-words': require('../../assets/badges/emblem-garden-words.webp') as number,
  mastery: require('../../assets/badges/emblem-mastery.webp') as number,
  mission: require('../../assets/badges/emblem-mission.webp') as number,
  perfect: require('../../assets/badges/emblem-perfect.webp') as number,
  ranked: require('../../assets/badges/emblem-ranked.webp') as number,
  'ranked-right': require('../../assets/badges/emblem-ranked-right.webp') as number,
  'ranked-win': require('../../assets/badges/emblem-ranked-win.webp') as number,
  right: require('../../assets/badges/emblem-right.webp') as number,
  room: require('../../assets/badges/emblem-room.webp') as number,
  'room-right': require('../../assets/badges/emblem-room-right.webp') as number,
  solo: require('../../assets/badges/emblem-solo.webp') as number,
  star: require('../../assets/badges/emblem-star.webp') as number,
  topic: require('../../assets/badges/emblem-topic.webp') as number,
  'topic-right': require('../../assets/badges/emblem-topic-right.webp') as number,
  'topic-type': require('../../assets/badges/emblem-topic-type.webp') as number,
  type: require('../../assets/badges/emblem-type.webp') as number,
  wardrobe: require('../../assets/badges/emblem-wardrobe.webp') as number,
  week: require('../../assets/badges/emblem-week.webp') as number,
};

export const badgeEmblem = (a: { id: string; category: string }): number => EMBLEM[emblemOf(a)];
