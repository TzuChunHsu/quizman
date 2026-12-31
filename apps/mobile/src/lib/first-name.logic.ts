/** 取名字 on the first sign-in: whether this player still carries the name the server made up. Pure. */
export interface NamedPlayer {
  nickname: string;
  publicAlias: string;
  nicknameFreeChange: boolean;
}

/** A new account is called 玩家XXXXX and has the alias Player-XXXXX (services/api profiles.ts). */
export function hasMadeUpName(p: NamedPlayer): boolean {
  const code = /^Player-(.+)$/.exec(p.publicAlias)?.[1];
  return p.nicknameFreeChange && !!code && p.nickname === `玩家${code}`;
}

/** What naming now leaves for later, so a slip of the finger is not a surprise. */
export function changesLeftText(freeLeft: number): string {
  const later = Math.max(0, freeLeft - 1);
  return later > 0 ? `之後還可以免費改 ${later} 次。` : '這會用掉免費改名的機會，看清楚再按喔。';
}
