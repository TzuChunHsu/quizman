export type MusicTrack = 'lobby' | 'stage' | 'final' | 'friends' | 'solo' | 'results';

export type BattlePhase = 'fight' | 'final';

type Ticket = { roomId: string; kind: 'ROOM' | 'RANKED' } | null;

/** Only a ticket bound to this exact screen may select a multiplayer score. */
export function audioScene(
  route: string | undefined,
  path: string,
  ticket: Ticket,
  resultPath: string | null,
  battle: { path: string; phase: BattlePhase } | null = null,
): MusicTrack {
  if ((route === 'match' || route === 'run') && resultPath === path) return 'results';
  if (route === 'run') return battle?.path === path && battle.phase === 'final' ? 'final' : 'solo';
  if (route === 'match' && ticket && path === `/match/${encodeURIComponent(ticket.roomId)}`) {
    // the fight has its own score, and the multiplied questions at the end a faster one
    if (battle?.path === path) return battle.phase === 'final' ? 'final' : 'stage';
    return ticket.kind === 'ROOM' ? 'friends' : 'stage';
  }
  return 'lobby';
}

/** Existing CMS lists continue to silence/enable gameplay as a group; no extra asset IDs to publish. */
export function musicAllowed(track: MusicTrack, ids: readonly string[] | undefined): boolean {
  const key = track === 'friends' || track === 'solo' || track === 'final' ? 'stage' : track;
  return !ids || ids.includes(`bgm_${key}`);
}

/** Gameplay SFX still sit in front of the score; the ranked mix hits harder through rhythm, too. */
export function trimForTrack(track: MusicTrack): number {
  if (track === 'stage' || track === 'final') return 0.36;
  if (track === 'lobby' || track === 'results') return 0.32;
  return 0.27;
}
