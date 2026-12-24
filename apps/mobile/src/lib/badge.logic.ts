/**
 * Which emblem and number an achievement's badge carries (docs/DESIGN_SYSTEM.md §Badges). Pure; the pictures are in
 * badge-art.ts. An achievement added later in the CMS falls back to the emblem of its category.
 */
export type Emblem =
  | 'breaker'
  | 'chain'
  | 'chest'
  | 'classic'
  | 'classic-right'
  | 'climb'
  | 'days'
  | 'first'
  | 'garden'
  | 'garden-win'
  | 'garden-words'
  | 'mastery'
  | 'mission'
  | 'perfect'
  | 'ranked'
  | 'ranked-right'
  | 'ranked-win'
  | 'right'
  | 'room'
  | 'room-right'
  | 'solo'
  | 'star'
  | 'topic'
  | 'topic-right'
  | 'topic-type'
  | 'type'
  | 'wardrobe'
  | 'week';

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
  days: ['active_days_30', 'active_days_100', 'days_played_3', 'days_played_14', 'days_played_60', 'games_200'],
  first: ['first_exam'],
  garden: ['first_survival', 'survival_10', 'survival_50', 'garden_runs_5', 'garden_runs_25', 'garden_runs_100'],
  'garden-win': ['garden_win_1', 'garden_win_10', 'garden_win_50'],
  'garden-words': ['garden_words_10', 'garden_words_100', 'garden_words_500'],
  mastery: ['topic_mastery_1', 'topic_mastery_5', 'topic_choice_50', 'topic_choice_500', 'topic_choice_5000'],
  mission: ['first_mission', 'missions_10', 'missions_100', 'missions_500'],
  perfect: ['perfect_1', 'perfect_10', 'perfect_50'],
  ranked: ['first_ranked', 'ranked_games_100', 'rank_games_5', 'rank_games_25', 'rank_games_250'],
  'ranked-right': ['rank_right_50', 'rank_right_500', 'rank_right_2500'],
  'ranked-win': ['ranked_first_win', 'ranked_wins_10', 'ranked_wins_50', 'ranked_wins_100'],
  right: ['right_100', 'right_1000', 'right_5000', 'right_10000', 'first_ten_right'],
  room: ['room_first', 'room_10', 'room_50', 'room_sessions_5', 'room_sessions_25', 'room_sessions_100'],
  'room-right': ['room_right_10', 'room_right_100', 'room_right_500'],
  solo: ['solo_10', 'solo_50', 'solo_250', 'questions_1000', 'questions_5000'],
  star: ['three_star_1', 'three_star_10', 'three_star_30'],
  topic: ['topic_games_50', 'topic_runs_25', 'topic_runs_5', 'topic_runs_100'],
  'topic-right': ['topic_right_50', 'topic_right_500', 'topic_right_2500'],
  'topic-type': ['topic_type_10', 'topic_type_50', 'topic_type_250'],
  type: ['typist_100', 'typist_500', 'type_right_10', 'type_right_1000', 'type_right_5000'],
  wardrobe: ['first_collect', 'collect_5', 'collect_20', 'collect_50', 'wardrobe_3', 'wardrobe_10', 'wardrobe_30'],
  week: ['weekly_missions_10', 'weekly_done_1', 'weekly_done_5', 'weekly_done_50', 'login_3', 'login_7', 'login_30'],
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

export const emblemOf = (a: { id: string; category: string }): Emblem =>
  BY_ID.get(a.id) ?? BY_CATEGORY[a.category] ?? 'star';

/**
 * How many times it takes, as the small number plate on the badge ("50", "2.5千"). Frame, emblem and number together
 * make every badge a different one (badge-art.test.ts); a first time has no number.
 */
export function badgeCount(id: string): string | null {
  const n = id === 'first_ten_right' ? 10 : Number(/_(\d+)$/.exec(id)?.[1] ?? 0);
  if (!n) return null;
  return n >= 10_000 ? `${n / 10_000}萬` : n >= 1000 ? `${n / 1000}千` : String(n);
}

/** What makes a badge look the way it does; equal keys would be equal pictures (achievement-badges.test.ts in shared). */
export const badgeLook = (a: { id: string; category: string; rarity: string }) =>
  `${emblemOf(a)}|${a.rarity}|${badgeCount(a.id) ?? ''}`;
