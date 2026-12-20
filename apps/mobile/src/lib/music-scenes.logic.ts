export type MusicTrack = 'lobby' | 'stage' | 'friends' | 'solo' | 'results';

type Ticket = { roomId: string; kind: 'ROOM' | 'RANKED' } | null;

/** Only a ticket bound to this exact screen may select a multiplayer score. */
export function audioScene(
  route: string | undefined,
  path: string,
  ticket: Ticket,
  resultPath: string | null,
): MusicTrack {
  if ((route === 'match' || route === 'run') && resultPath === path) return 'results';
  if (route === 'run') return 'solo';
  if (route === 'match' && ticket && path === `/match/${encodeURIComponent(ticket.roomId)}`)
    return ticket.kind === 'ROOM' ? 'friends' : 'stage';
  return 'lobby';
}

/** Existing CMS lists continue to silence/enable gameplay as a group; no extra asset IDs to publish. */
export function musicAllowed(track: MusicTrack, ids: readonly string[] | undefined): boolean {
  const key = track === 'friends' || track === 'solo' ? 'stage' : track;
  return !ids || ids.includes(`bgm_${key}`);
}

/** Gameplay SFX still sit in front of the score; the ranked mix hits harder through rhythm, too. */
export function trimForTrack(track: MusicTrack): number {
  if (track === 'stage') return 0.39;
  if (track === 'lobby' || track === 'results') return 0.32;
  return 0.27;
}
