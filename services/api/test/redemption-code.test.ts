import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  digestRedemptionCode,
  generateRedemptionCode,
  isGeneratedRedemptionCode,
  normalizeRedemptionCode,
} from '../src/services/redemption-code';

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

describe('generated single-use code format', () => {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

  it('produces distinct printable 16-symbol payloads with one check symbol', () => {
    const codes = Array.from({ length: 256 }, () => generateRedemptionCode());
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) {
      expect(code).toMatch(new RegExp(`^[${alphabet}]{17}$`));
      expect(isGeneratedRedemptionCode(code)).toBe(true);
    }
  });

  it('accepts case and visual grouping, but detects all single-symbol changes and adjacent swaps', () => {
    // Fixed vectors protect the format and catch swapping the last payload symbol with its check symbol.
    expect(isGeneratedRedemptionCode('2'.repeat(15) + '34')).toBe(true);
    expect(isGeneratedRedemptionCode('2'.repeat(15) + '43')).toBe(false);
    const code = generateRedemptionCode();
    expect(isGeneratedRedemptionCode(code.toLowerCase().replace(/(.{4})/g, '$1-'))).toBe(true);
    expect(isGeneratedRedemptionCode(code.slice(1))).toBe(false);
    expect(isGeneratedRedemptionCode('I' + code.slice(1))).toBe(false);
    for (let i = 0; i < code.length; i++) {
      for (const symbol of alphabet) {
        if (symbol !== code[i])
          expect(isGeneratedRedemptionCode(code.slice(0, i) + symbol + code.slice(i + 1))).toBe(false);
      }
      if (i < code.length - 1 && code[i] !== code[i + 1]) {
        const swapped = code.slice(0, i) + code[i + 1] + code[i] + code.slice(i + 2);
        expect(isGeneratedRedemptionCode(swapped)).toBe(false);
      }
    }
  });
});
