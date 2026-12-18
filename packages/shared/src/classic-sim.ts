import { ClassicV2, stageIncome, chestIncome } from './config/classic-v2';
import example from '../../../infra/directus/classic-v2.example.json';
const policy = ClassicV2.parse(example.rewards.classicV2);
// Exact conditional expectation for independent chest draws through each milestone.
for (const perfect of [false, true]) {
  for (const start of [0, 6]) {
    let coins = 0,
      noDrop = 1,
      duplicates = 0;
    for (let level = 1; level <= 60; level++) {
      coins += stageIncome(level, policy).coins;
      if (level % 3) continue;
      const chest = chestIncome(policy, level, start + level / 3 - 1, perfect ? 15 : 0, perfect, perfect);
      coins += chest.awarded;
      noDrop *= 1 - chest.tier.rates.reduce((s, n) => s + n, 0) / 10000;
      duplicates += chest.tier.rates.reduce((s, n, i) => s + (n * policy.duplicate[i]!) / 10000, 0);
      console.log(
        JSON.stringify({
          perfect,
          firstRun: start === 0,
          level,
          coins,
          chanceAtLeastOnePct: +((1 - noDrop) * 100).toFixed(2),
          expectedExtraIfAllOwned: +duplicates.toFixed(2),
        }),
      );
    }
  }
}
