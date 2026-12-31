import { z } from 'zod';

const pct = z.int().min(0).max(100);
// Rating, easy/normal/hard accuracy (%), MC response, recall, per character (ms), skip when unsure (%).
const anchor = z.tuple([
  z.int().min(0).max(5000),
  pct,
  pct,
  pct,
  z.int().min(900).max(20000),
  z.int().min(500).max(12000),
  z.int().min(100).max(1500),
  pct,
]);
export const RivalRulesSchema = z.strictObject({
  enabled: z.boolean(),
  mcEnabled: z.boolean(),
  duelEnabled: z.boolean(),
  waitSeconds: z
    .array(z.tuple([z.int().min(5).max(90), z.int().min(5).max(90)]))
    .length(7)
    .refine((rows) => rows.every(([low, high]) => low <= high), 'Invalid wait window'),
  maxGap: z.int().min(0).max(120),
  formPct: z.int().min(0).max(6),
  specialtyPct: z.int().min(0).max(15),
  curve: z
    .array(anchor)
    .min(2)
    .max(40)
    .refine(
      (rows) =>
        rows.every(([rating, e, n, h, mc, recall, typing, skip], i) => {
          const prev = rows[i - 1];
          return (
            e >= n &&
            n >= h &&
            (!prev ||
              (rating > prev[0] &&
                e >= prev[1] &&
                n >= prev[2] &&
                h >= prev[3] &&
                mc <= prev[4] &&
                recall <= prev[5] &&
                typing <= prev[6] &&
                skip >= prev[7]))
          );
        }),
      'Rating must increase, accuracy and skip rates cannot fall, response times cannot rise',
    ),
  dailyRated: z.int().min(0).max(5),
  seasonGain: z.int().min(0).max(100),
  eloPct: z.int().min(0).max(50),
  coinPct: pct,
  xpPct: pct,
});
export type RivalRules = z.infer<typeof RivalRulesSchema>;
export const DEFAULT_RIVALS: RivalRules = {
  // Practice on either open track. Rated games require explicit release settings.
  enabled: true,
  mcEnabled: true,
  duelEnabled: true,
  // Owner, 2026-12-31: 30 to 45 seconds in every tier
  waitSeconds: [
    [30, 45],
    [30, 45],
    [30, 45],
    [30, 45],
    [30, 45],
    [30, 45],
    [30, 45],
  ],
  maxGap: 120,
  formPct: 6,
  specialtyPct: 12,
  dailyRated: 0,
  seasonGain: 100,
  eloPct: 50,
  coinPct: 100,
  xpPct: 100,
  curve: [
    [600, 55, 33, 25, 6500, 3500, 650, 25],
    [700, 60, 37, 27, 6200, 3330, 620, 28],
    [800, 66, 42, 29, 5900, 3160, 585, 32],
    [900, 71, 47, 32, 5600, 3000, 550, 35],
    [967, 75, 51, 35, 5300, 2830, 520, 40],
    [1034, 78, 55, 38, 5000, 2660, 485, 45],
    [1100, 82, 59, 42, 4700, 2500, 450, 50],
    [1167, 85, 64, 46, 4500, 2330, 430, 55],
    [1234, 88, 68, 50, 4300, 2170, 405, 60],
    [1300, 90, 72, 54, 4100, 2000, 380, 65],
    [1367, 92, 76, 58, 3900, 1870, 360, 68],
    [1434, 93, 79, 62, 3700, 1730, 340, 72],
    [1500, 94, 82, 66, 3500, 1600, 320, 75],
    [1567, 95, 85, 70, 3300, 1500, 305, 78],
    [1634, 96, 87, 74, 3100, 1400, 285, 82],
    [1700, 97, 89, 78, 2900, 1300, 270, 85],
    [1900, 98, 93, 85, 2600, 1100, 230, 90],
    [2100, 99, 96, 90, 2400, 1000, 210, 92],
  ],
};
export function rivalEnabled(r: RivalRules | undefined, mode: string): r is RivalRules {
  return !!r?.enabled && (mode === 'MULTIPLE_CHOICE' ? r.mcEnabled : mode === 'TEXT_ENTRY' && r.duelEnabled);
}
