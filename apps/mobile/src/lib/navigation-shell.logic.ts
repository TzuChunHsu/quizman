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

/** A game in play or its result: entering and leaving it is a cut to another scene, not a page of the lobby. */
export const isGameRoute = (first: string | undefined) => first === 'run' || first === 'match';

export function showAppTabs(segments: readonly string[], blocked: boolean): boolean {
  return segments.length > 0 && !blocked && !IMMERSIVE_ROUTES.has(segments[0] ?? '');
}

/** Pages above the tabs belong to one of them, however they were opened; the rest keep the tab they came from. */
const HOME_OF: Readonly<Record<string, AppTabName>> = {
  wardrobe: 'shop',
  settings: 'profile',
  history: 'profile',
  achievements: 'profile',
  friends: 'profile',
  referral: 'profile',
  redeem: 'profile',
  'profile-edit': 'profile',
  leaderboard: 'battle',
};

export function appTabForSegments(segments: readonly string[], previousTab: string | undefined): AppTabName {
  const first = segments[0] ?? '';
  // the first tab's own path is empty: ['(tabs)']
  const name = first === '(tabs)' ? (segments[1] ?? 'index') : (HOME_OF[first] ?? previousTab);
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
