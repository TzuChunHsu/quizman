/** One battle beat per question and side: somebody locked an answer. */
export type ArenaBeat = { key: string; side: 'self' | 'rival' };

export function lockBeat(question: number, active: number, own: boolean, hideRival: boolean): ArenaBeat | null {
  if (active < 0 || question !== active || (!own && hideRival)) return null;
  const side = own ? 'self' : 'rival';
  return { key: `${question}:${side}`, side };
}
