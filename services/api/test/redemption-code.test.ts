import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { digestRedemptionCode, normalizeRedemptionCode } from '../src/services/redemption-code';

describe('server-only redemption code identifiers', () => {
  const key = '84'.repeat(32);

  it('normalizes ASCII case and visual grouping to the same identifier', async () => {
    expect(normalizeRedemptionCode('  Game-2026 xy ')).toBe('GAME2026XY');
    const expected = createHmac('sha256', key).update('quizman.redemption/v1:1:GAME2026XY').digest('hex');
    await expect(digestRedemptionCode(key, 1, '  Game-2026 xy ')).resolves.toBe(expected);
    await expect(digestRedemptionCode(key, 1, 'GAME2026XY')).resolves.toBe(expected);
  });

  it('rejects invalid, deceptive or oversize input without including the input in errors', async () => {
    for (const input of [
      'SHORT',
      '１２３４５６７８',
      'GAME-2026\u200bXY',
      'GAME\n2026XY',
      'GAME_2026XY',
      'A'.repeat(33),
      ' '.repeat(65),
    ]) {
      expect(normalizeRedemptionCode(input)).toBeNull();
      await expect(digestRedemptionCode(key, 1, input)).resolves.toBeNull();
    }
  });

  it('binds the digest to the dedicated key and key version, and rejects malformed key config', async () => {
    const digest = await digestRedemptionCode(key, 1, 'GAME2026XY');
    expect(await digestRedemptionCode(key, 2, 'GAME2026XY')).not.toBe(digest);
    expect(await digestRedemptionCode('42'.repeat(32), 1, 'GAME2026XY')).not.toBe(digest);
    await expect(digestRedemptionCode('weak-secret', 1, 'GAME2026XY')).rejects.toThrow(
      'Invalid redemption key configuration',
    );
    await expect(digestRedemptionCode(key, 0, 'GAME2026XY')).rejects.toThrow('Invalid redemption key configuration');
  });
});
