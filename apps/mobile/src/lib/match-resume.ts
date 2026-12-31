/**
 * Back into a running match after the app was closed or killed. The connection ticket itself is never written down:
 * only which room it was, and the server issues a new ticket if the seat is still this player's.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useMatchTicket, type MatchTicket } from '../state/match';
import { api, ApiError } from './api';
import { readSavedMatch, type SavedMatch } from './match-resume.logic';

const KEY = 'match.resume.v1';

export function rememberMatch(userId: string, t: MatchTicket) {
  const m: SavedMatch = {
    userId,
    roomId: t.roomId,
    kind: t.kind,
    url: t.url,
    ...(t.code ? { code: t.code } : {}),
    ...(t.inviteUrl ? { inviteUrl: t.inviteUrl } : {}),
    at: Date.now(),
  };
  void AsyncStorage.setItem(KEY, JSON.stringify(m)).catch(() => undefined);
}

export function forgetMatch() {
  void AsyncStorage.removeItem(KEY).catch(() => undefined);
}

/** A ticket for the match that was running, or null when there is none or it is over. */
export async function resumeMatch(userId: string): Promise<MatchTicket | null> {
  const saved = readSavedMatch(await AsyncStorage.getItem(KEY).catch(() => null), userId, Date.now());
  if (!saved) return null;
  try {
    const r = await api<{ roomId: string; ws: { url: string; ticket: string } }>(`/v1/rooms/${saved.roomId}/ticket`, {
      method: 'POST',
    });
    if (useMatchTicket.getState().t) return null; // the player already went somewhere else
    return {
      kind: saved.kind,
      roomId: r.roomId,
      url: r.ws.url,
      ticket: r.ws.ticket,
      ...(saved.code ? { code: saved.code } : {}),
      ...(saved.inviteUrl ? { inviteUrl: saved.inviteUrl } : {}),
    };
  } catch (e) {
    // refused: the match ended or the seat is gone. Without a connection the next launch may still try.
    if (e instanceof ApiError && e.code !== 'NETWORK' && e.code !== 'TEMPORARY_UNAVAILABLE') forgetMatch();
    return null;
  }
}
