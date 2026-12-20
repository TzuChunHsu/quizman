export type ArenaBeat =
  | { key: string; side: 'self' | 'rival' }
  | { key: string; tone: 'hit' | 'miss' | 'swing' | 'break' };

export function lockBeat(question: number, active: number, own: boolean, hideRival: boolean): ArenaBeat | null {
  if (active < 0 || question !== active || (!own && hideRival)) return null;
  const side = own ? 'self' : 'rival';
  return { key: `${question}:${side}`, side };
}

export function revealBeat(
  question: number,
  live: { question: number; overtook: boolean; brokeStreak: boolean } | null,
  correct: boolean | undefined,
): ArenaBeat | null {
  if (!live || live.question !== question || correct === undefined) return null;
  return {
    key: `${question}:reveal`,
    tone: live.overtook ? 'swing' : live.brokeStreak ? 'break' : correct ? 'hit' : 'miss',
  };
}
