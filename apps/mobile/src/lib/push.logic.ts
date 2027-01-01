/** Push notifications (ADR 0049): what a tap opens and when the player is asked. No native code here. */
import { noticeDestination } from './announcements.logic';
import { INVITE_CODE } from './invite.logic';

export interface PushData {
  sendId?: unknown;
  screen?: unknown;
  room?: unknown;
}

/** Where a tapped notification leads: the friend's room, one of the fixed screens, or the front page. */
export function pushRoute(data: PushData | null | undefined, platform: string): string {
  if (typeof data?.room === 'string' && INVITE_CODE.test(data.room)) return `/r/${data.room}`;
  const to =
    typeof data?.screen === 'string'
      ? noticeDestination({ action_screen: data.screen, link_url: null } as never, platform)
      : null;
  return to?.kind === 'screen' ? to.route : '/';
}

export const pushSendId = (data: PushData | null | undefined): string | null =>
  typeof data?.sendId === 'string' && /^[0-9a-f-]{36}$/i.test(data.sendId) ? data.sendId : null;

export const isPlaying = (path: string) => /^\/(match|run)\//.test(path);

/**
 * The question is asked once, on the way back from a finished game: by then the player knows what they would be told
 * about, and iOS allows a single system prompt.
 */
export function shouldAskForPush(s: {
  offered: boolean;
  permission: 'granted' | 'denied' | 'undetermined' | null;
  asked: boolean;
  from: string;
  to: string;
}): boolean {
  return s.offered && s.permission === 'undetermined' && !s.asked && isPlaying(s.from) && !isPlaying(s.to);
}
