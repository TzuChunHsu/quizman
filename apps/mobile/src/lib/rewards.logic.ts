/**
 * Reward wording shared by achievements, missions and chests (operations-ready §1, §3). Pure; unit-tested in
 * rewards.test.ts. Every number comes from the server: the definition before a claim, the payout after it.
 */
import { gemName, type ResourceNames } from './mail.logic';
import type { RewardView } from './record.logic';

export type ItemNames = Record<string, { name: string; type?: string }> | undefined;

const TYPE_WORD: Record<string, string> = {
  title: '稱號',
  avatar: '頭像',
  frame: '頭像框',
  nameplate: '名牌',
  emote_pack: '表情包',
  profile_background: '個人頁背景',
  battle_background: '對戰背景',
  vs_banner: '對戰橫幅',
  answer_effect: '答題特效',
  victory_animation: '勝利動畫',
  home_theme: '首頁主題',
};

/** One phrase per part of a reward, in a fixed order: coins, 靈感, 汪鑽, then each cosmetic by name. */
export function rewardParts(r: RewardView | null | undefined, names: ResourceNames, items?: ItemNames): string[] {
  if (!r) return [];
  const out: string[] = [];
  if ((r.coins ?? 0) > 0) out.push(`${names.coins} ×${(r.coins ?? 0).toLocaleString('zh-TW')}`);
  if ((r.credits ?? 0) > 0) out.push(`${names.play_credit} ×${r.credits}`);
  if ((r.gems ?? 0) > 0) out.push(`${gemName(names)} ×${r.gems}`);
  for (const id of r.items ?? []) {
    const it = items?.[id];
    const word = it?.type ? (TYPE_WORD[it.type] ?? '造型') : '造型';
    out.push(it ? `${word}「${it.name}」` : '限定造型');
  }
  return out;
}

export function rewardText(r: RewardView | null | undefined, names: ResourceNames, items?: ItemNames): string {
  const parts = rewardParts(r, names, items);
  return parts.length ? parts.join('、') : '';
}

/** What a claim actually paid (the server's payout, not the definition). */
export interface RewardPaidView {
  coins: number;
  credits: number;
  gems: number;
  items: { granted: string[]; duplicates: string[]; skipped: string[] };
  gemsWithheld?: number;
  alreadyClaimed?: boolean;
}

/** The success line after a claim. Owned items are named as already owned; held-back 汪鑽 point to linking. */
export function claimedText(p: RewardPaidView, names: ResourceNames, items?: ItemNames): string {
  if (p.alreadyClaimed) return '這份獎勵之前已經領過了。';
  const got = rewardParts({ coins: p.coins, credits: p.credits, gems: p.gems, items: p.items.granted }, names, items);
  const head = got.length ? `領到 ${got.join('、')}。` : '已領取。';
  const tail: string[] = [];
  if (p.items.duplicates.length) tail.push(`已擁有的造型 ${p.items.duplicates.length} 件不重複發放。`);
  if ((p.gemsWithheld ?? 0) > 0) tail.push(`綁定帳號後才能領 ${gemName(names)}。`);
  return [head, ...tail].join('');
}

/** A refused claim, in player words. */
export function claimRefusedText(code: string | undefined, fallback: string): string {
  switch (code) {
    case 'GUEST_NOT_ALLOWED':
      return '這份獎勵含汪鑽，綁定 Google、Facebook 或 Apple 帳號後就能領。';
    case 'EXPIRED':
      return '這一期已經結束，獎勵不能再領了。';
    case 'FEATURE_UNAVAILABLE':
      return '領獎功能暫時關閉，晚點再試。';
    case 'INVALID_STATE':
      return '還沒達成，或這份獎勵已經領過了。';
    default:
      return fallback;
  }
}
