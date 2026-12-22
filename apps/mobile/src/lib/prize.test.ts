import { describe, expect, it } from 'vitest';
import { prizeCaption } from './prize.logic';

const names = ['靈感', '柯基幣', '汪鑽'];

describe('prizeCaption', () => {
  it('drops amounts the rows already show', () => {
    expect(prizeCaption('柯基幣 ×60、汪鑽 ×5　經驗值 +20', names)).toBe('');
    expect(prizeCaption('100 柯基幣、2 靈感', names)).toBe('');
  });
  it('keeps what a row cannot show', () => {
    expect(prizeCaption('柯基幣 ×60、金色頭像框', names)).toBe('金色頭像框');
    expect(prizeCaption('10 汪鑽\n有 2 份含汪鑽的獎勵，綁定帳號後就能領。', names)).toBe(
      '有 2 份含汪鑽的獎勵，綁定帳號後就能領。',
    );
  });
});
