/**
 * A friend's invitation to their room, shown over whatever page the player is on (docs/SOCIAL_SYSTEM.md). The list
 * comes with the presence answer, so it costs no request of its own. Pure helpers only.
 */
export interface RoomInvite {
  invitationId: string;
  roomCode: string;
  from: string;
  expiresAt: string;
  mode: string | null;
}

/** What the server sent, without anything this app cannot use. */
export function readInvites(raw: unknown): RoomInvite[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((x: Partial<RoomInvite> | null) =>
    x &&
    typeof x.invitationId === 'string' &&
    typeof x.roomCode === 'string' &&
    typeof x.from === 'string' &&
    Number.isFinite(Date.parse(x.expiresAt ?? ''))
      ? [
          {
            invitationId: x.invitationId,
            roomCode: x.roomCode,
            from: x.from,
            expiresAt: x.expiresAt!,
            mode: typeof x.mode === 'string' ? x.mode : null,
          },
        ]
      : [],
  );
}

/** One invitation, sent once: the host may send it again, which is a new one to the player. */
export const inviteKey = (i: RoomInvite) => `${i.invitationId}@${i.expiresAt}`;

/** The invitation to show: the newest that was not answered and still leaves time to answer. */
export const currentInvite = (
  invites: readonly RoomInvite[],
  answered: ReadonlySet<string>,
  now: number,
): RoomInvite | undefined => invites.find((i) => !answered.has(inviteKey(i)) && Date.parse(i.expiresAt) - now > 5_000);

/** Pages that an invitation must not cover: a game, the ranked queue, signing in and joining a room. */
const BUSY = new Set(['match', 'run', 'ranked', 'welcome', 'tutorial', 'r', 'f', 'auth']);
export const invitesWelcome = (page: string | undefined): boolean => !page || !BUSY.has(page);

/** The game of the room in the words of the room page. */
export const inviteGame = (mode: string | null): string =>
  mode === 'CATEGORY_SURVIVAL' ? '逛三園' : mode === 'QUIZ_DUEL' ? '極限攻防' : '搶答比賽';
