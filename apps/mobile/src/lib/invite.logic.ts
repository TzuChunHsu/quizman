/**
 * Pending invite: a signed-out player who opens /r/CODE?t=TOKEN is sent to /welcome first. The invite is kept in
 * memory and replayed once after sign-in instead of being dropped on the way to the home tab. It expires after
 * `PENDING_INVITE_TTL_MS`; the server still checks the code and token when the player joins.
 */
export const INVITE_CODE = /^[A-HJ-NP-Z2-9]{6}$/;
export const PENDING_INVITE_TTL_MS = 30 * 60_000;
const INVITE_TOKEN = /^[A-Za-z0-9_-]{1,256}$/;

export interface PendingInvite {
  code: string;
  token?: string;
  at: number;
}

const first = (v: unknown): string | undefined =>
  typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : undefined;

/** The invite on the current route, if the route is /r/[code] with a well-formed code. */
export function pendingInviteFrom(
  segments: readonly string[],
  params: { code?: unknown; t?: unknown },
  now: number,
): PendingInvite | null {
  if (segments[0] !== 'r') return null;
  const code = first(params.code)?.toUpperCase();
  if (!code || !INVITE_CODE.test(code)) return null;
  const token = first(params.t);
  return { code, ...(token && INVITE_TOKEN.test(token) ? { token } : {}), at: now };
}

/** Where to go after sign-in: the invite route while it is fresh, otherwise null (the home tab). */
export function pendingInviteHref(p: PendingInvite | null, now: number): string | null {
  if (!p || now - p.at > PENDING_INVITE_TTL_MS || now < p.at) return null;
  return p.token ? `/r/${p.code}?t=${encodeURIComponent(p.token)}` : `/r/${p.code}`;
}
