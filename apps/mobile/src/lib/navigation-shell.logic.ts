/** Public tab destinations; all other non-immersive screens are ordinary root stack pushes. */
export const APP_TABS = [
  { name: 'index', href: '/', label: '首頁', icon: 'home' },
  { name: 'topics', href: '/topics', label: '主題', icon: 'book' },
  { name: 'battle', href: '/battle', label: '對戰', icon: 'buzzer' },
  { name: 'shop', href: '/shop', label: '造型館', icon: 'store' },
  { name: 'profile', href: '/profile', label: '玩家', icon: 'idcard' },
] as const;
export type AppTabName = (typeof APP_TABS)[number]['name'];

export const homeRankedOptions = [
  { mode: 'MULTIPLE_CHOICE', title: '選擇題', art: 'ranked' },
  { mode: 'TEXT_ENTRY', title: '極限攻防', art: 'duel' },
] as const;

const IMMERSIVE_ROUTES = new Set([
  'welcome',
  'run',
  'match',
  'r',
  'classic',
  'ranked',
  'room',
  'topic',
  'tutorial',
  'store',
]);

export function showAppTabs(segments: readonly string[], blocked: boolean): boolean {
  return segments.length > 0 && !blocked && !IMMERSIVE_ROUTES.has(segments[0] ?? '');
}

export function appTabForSegments(segments: readonly string[], previousTab: string | undefined): AppTabName {
  const name = segments[0] === '(tabs)' ? segments[1] : previousTab;
  return APP_TABS.find((tab) => tab.name === name)?.name ?? 'index';
}

/** Only intentional navigation out of a confirmed friend room can release its entry. */
export function shouldLeaveFriendRoom(
  roomId: string,
  ticket: { roomId: string; kind: 'ROOM' | 'RANKED' } | null,
  lobbyKind: 'ROOM' | 'RANKED' | undefined,
  finished: boolean,
): boolean {
  return !!ticket && ticket.roomId === roomId && (lobbyKind ?? ticket.kind) === 'ROOM' && !finished;
}
