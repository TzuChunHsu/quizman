import { z } from 'zod';
const amount = z.int().min(0).max(1000);
const odds = z.int().min(0).max(10000);
const band = z
  .strictObject({
    from: z.int().min(1).max(60),
    name: z.string().trim().min(1).max(24),
    base: amount,
    rates: z.tuple([odds, odds, odds]),
  })
  .refine((x) => x.rates.reduce((a, b) => a + b, 0) <= 10000, 'Total odds exceed 100%');
const item = z.strictObject({ id: z.string().regex(/^[a-z0-9_-]{1,64}$/), weight: z.int().min(1).max(10000) });
export const ClassicV2 = z.strictObject({
  topicId: z.uuid(),
  levelCoins: z.array(amount.min(1)).length(9),
  levelXp: z.array(amount).length(9),
  bonusPercent: z.array(z.int().min(0).max(100)).length(5),
  tiers: z
    .array(band)
    .min(1)
    .max(20)
    .refine((a) => a[0]?.from === 1 && a.every((x, i) => !i || x.from > a[i - 1]!.from), 'Start at 1 and sort tiers'),
  items: z
    .array(item)
    .max(500)
    .refine((a) => new Set(a.map((i) => i.id)).size === a.length),
  duplicate: z.tuple([amount, amount, amount]),
  dailyPercent: z.array(z.int().min(100).max(300)).max(20),
  repeats: z.strictObject({
    EASY: z.tuple([amount, amount, amount, amount]),
    NORMAL: z.tuple([amount, amount, amount, amount]),
    HARD: z.tuple([amount, amount, amount, amount]),
  }),
});
export type ClassicPolicy = z.infer<typeof ClassicV2>;
export function stageIncome(level: number, p: ClassicPolicy) {
  const i = level <= 30 ? Math.floor((level - 1) / 6) : level < 40 ? 5 : level < 50 ? 6 : level < 60 ? 7 : 8;
  return { coins: p.levelCoins[i]!, xp: p.levelXp[i]! };
}
export function chestIncome(
  p: ClassicPolicy,
  level: number,
  opened: number,
  streak: number,
  clean: boolean,
  fast: boolean,
) {
  const tier = p.tiers.filter((t) => level >= t.from).at(-1)!;
  const b = p.bonusPercent;
  const percent =
    100 + (streak >= 5 ? b[Math.min(3, Math.floor(streak / 5)) - 1]! : 0) + (clean ? b[3]! : 0) + (fast ? b[4]! : 0);
  const raw = Math.floor((tier.base * percent) / 100);
  const daily = p.dailyPercent[opened] ?? 100;
  return { tier, percent, daily, raw, awarded: Math.floor((tier.base * percent * daily) / 10000) };
}
export function rarityIndex(rates: readonly number[], roll: number) {
  let total = 0;
  return rates.findIndex((rate) => roll < (total += rate));
}
