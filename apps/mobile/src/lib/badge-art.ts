/**
 * Achievement badges (batch 6 art): a frame that gets richer with difficulty, and the emblem of what was done. An
 * achievement added later in the CMS falls back to the emblem of its category.
 */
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

const EMBLEM = {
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
type Emblem = keyof typeof EMBLEM;

const USED_BY: Record<Emblem, readonly string[]> = {
  breaker: ['streak_breaker_1', 'streak_breaker_10', 'rank_break_3', 'rank_break_5', 'rank_break_25'],
  chain: [
    'classic_chain_5',
    'classic_chain_10',
    'classic_chain_20',
    'topic_chain_3',
    'topic_chain_5',
    'topic_chain_10',
  ],
  chest: ['chests_1', 'chests_7', 'chests_30'],
  classic: ['classic_games_50', 'classic_games_200', 'classic_runs_5', 'classic_runs_25', 'classic_runs_100'],
  'classic-right': ['classic_right_50', 'classic_right_500', 'classic_right_2500'],
  climb: ['classic_level_5', 'classic_level_10', 'classic_level_15', 'classic_level_20'],
  days: [
    'login_3',
    'login_7',
    'login_30',
    'active_days_30',
    'active_days_100',
    'days_played_3',
    'days_played_14',
    'days_played_60',
    'games_200',
  ],
  first: ['first_exam', 'first_ten_right'],
  garden: ['first_survival', 'survival_10', 'survival_50', 'garden_runs_5', 'garden_runs_25', 'garden_runs_100'],
  'garden-win': ['garden_win_1', 'garden_win_10', 'garden_win_50'],
  'garden-words': ['garden_words_10', 'garden_words_100', 'garden_words_500'],
  mastery: ['topic_mastery_1', 'topic_mastery_5'],
  mission: ['first_mission', 'missions_10', 'missions_100', 'missions_500'],
  perfect: ['perfect_1', 'perfect_10', 'perfect_50'],
  ranked: ['first_ranked', 'ranked_games_100', 'rank_games_5', 'rank_games_25', 'rank_games_250'],
  'ranked-right': ['rank_right_50', 'rank_right_500', 'rank_right_2500'],
  'ranked-win': ['ranked_first_win', 'ranked_wins_10', 'ranked_wins_50', 'ranked_wins_100'],
  right: ['right_100', 'right_1000', 'right_5000', 'right_10000', 'questions_1000', 'questions_5000'],
  room: ['room_first', 'room_10', 'room_50', 'room_sessions_5', 'room_sessions_25', 'room_sessions_100'],
  'room-right': ['room_right_10', 'room_right_100', 'room_right_500'],
  solo: ['solo_10', 'solo_50', 'solo_250'],
  star: ['three_star_1', 'three_star_10', 'three_star_30'],
  topic: ['topic_games_50', 'topic_runs_25', 'topic_runs_5', 'topic_runs_100'],
  'topic-right': [
    'topic_right_50',
    'topic_right_500',
    'topic_right_2500',
    'topic_choice_50',
    'topic_choice_500',
    'topic_choice_5000',
  ],
  'topic-type': ['topic_type_10', 'topic_type_50', 'topic_type_250'],
  type: ['typist_100', 'typist_500', 'type_right_10', 'type_right_1000', 'type_right_5000'],
  wardrobe: ['first_collect', 'collect_5', 'collect_20', 'collect_50', 'wardrobe_3', 'wardrobe_10', 'wardrobe_30'],
  week: ['weekly_missions_10', 'weekly_done_1', 'weekly_done_5', 'weekly_done_50'],
};
const BY_ID = new Map(Object.entries(USED_BY).flatMap(([e, ids]) => ids.map((id) => [id, e as Emblem] as const)));
const BY_CATEGORY: Record<string, Emblem> = {
  NEWCOMER: 'first',
  KNOWLEDGE: 'right',
  CLASSIC: 'classic',
  TOPIC: 'topic',
  RANKED: 'ranked',
  SOCIAL: 'room',
  GROWTH: 'days',
  COLLECTION: 'wardrobe',
};

export const badgeEmblem = (a: { id: string; category: string }): number =>
  EMBLEM[BY_ID.get(a.id) ?? BY_CATEGORY[a.category] ?? 'star'];
