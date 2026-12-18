import type { TxSql } from '@ka/db';
import { cryptoRng, randomInt } from '@ka/game-engine';
import { rarityIndex, type ClassicPolicy } from '@ka/shared';
import { grantItems } from './reward-grant';

export async function classicDrop(
  tx: TxSql,
  p: ClassicPolicy,
  rates: number[],
  release: string,
  user: string,
  now: number,
) {
  const rng = cryptoRng();
  const index = rarityIndex(rates, randomInt(rng, 10000));
  if (index < 0 || !p.items.length) return null;
  const rarity = ['common', 'rare', 'epic'][index]!;
  const weights = new Map(p.items.map((x) => [x.id, x.weight]));
  const rows = await tx<{ item_id: string; name: string; owned: boolean }[]>`
 SELECT s.item_id,s.name,i.item_id IS NOT NULL AS owned
 FROM content.release_shop_items s LEFT JOIN economy.inventory i ON i.user_id=${user} AND i.item_id=s.item_id
 WHERE s.release_id=${release} AND s.item_id=ANY(${[...weights.keys()]}::text[])
 AND NOT s.is_default AND s.item_type <> 'bundle' AND s.rarity=${rarity}
 AND (s.currency='coins' OR (s.unlock_only AND 'LEVEL'=ANY(s.acquisition)))
 AND (s.available_from IS NULL OR s.available_from<=${new Date(now)})
 AND (s.available_to IS NULL OR s.available_to>${new Date(now)})`;
  if (!rows.length) return null;
  const available = rows.filter((r) => !r.owned);
  if (available.length) {
    let ticket = randomInt(
      rng,
      available.reduce((n, r) => n + weights.get(r.item_id)!, 0),
    );
    const pick = available.find((r) => (ticket -= weights.get(r.item_id)!) < 0)!;
    const result = await grantItems(tx, release, user, [pick.item_id], 'REWARD');
    if (result.granted.length) return { rarity, itemId: pick.item_id, name: pick.name, coins: 0 };
    if (!result.duplicates.length) return null;
  }
  return { rarity, coins: p.duplicate[index]! };
}
