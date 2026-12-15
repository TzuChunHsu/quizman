import type { AnySql } from '@ka/db';
import { encodeLocalBits } from '@ka/game-engine';
import { DEFAULT_CONFIG } from '@ka/shared';
import { expect, it, vi } from 'vitest';
import { loadLongTermSelectionInputs } from '../src/services/exposure-v2';

const cfg = { ...DEFAULT_CONFIG, flags: { ...DEFAULT_CONFIG.flags, longTermExposure: true } };
const families = Array.from({ length: 10_000 }, (_, n) => 'family-' + n);

it('does not send an entire large candidate bank for new players without exposure', async () => {
  const sql = vi.fn().mockResolvedValue([]);
  await loadLongTermSelectionInputs(sql as unknown as AnySql, cfg, ['new-player'], families);
  expect(sql).toHaveBeenCalledTimes(1);
  expect(sql.mock.calls[0]?.[0].join(' ')).toContain('player_long_term_exposures');
  expect(sql.mock.calls[0]?.[1]).toEqual(['new-player']);
});

it('counts only seen candidates across distinct players and sends numeric seen IDs instead of large candidate lists', async () => {
  const a = encodeLocalBits(1, [0, 1]);
  const b = encodeLocalBits(
    1,
    Array.from({ length: 513 }, (_, n) => n + 1),
  );
  const sql = vi.fn((strings: TemplateStringsArray, ...args: unknown[]) => {
    if (strings.join('').startsWith('exposure_id = ANY')) return args[0];
    if (strings.join('').includes('player_long_term_exposures'))
      return Promise.resolve([
        { segment_id: 1, encoding: a.encoding, payload: Buffer.from(a.payload) },
        { segment_id: 1, encoding: b.encoding, payload: Buffer.from(b.payload) },
      ]);
    return Promise.resolve([
      { exposure_id: '8192', fact_family_id: 'family-0' },
      { exposure_id: '8193', fact_family_id: 'family-1' },
      { exposure_id: '8194', fact_family_id: 'not-a-candidate' },
    ]);
  });
  const result = await loadLongTermSelectionInputs(sql as unknown as AnySql, cfg, ['a', 'a', 'b'], families);
  expect(result).toEqual({
    longTermSeenFamilies: new Set(['family-0', 'family-1']),
    playerSeenCounts: new Map([
      ['family-0', 1],
      ['family-1', 2],
    ]),
    playerCount: 2,
  });
  expect(sql.mock.calls[2]?.[1]).toHaveLength(514);
});
