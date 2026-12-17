import { describe, expect, it } from 'vitest';
import { toCsv } from '../src/services/analytics';

describe('analytics CSV text cells', () => {
  it('keeps formula-like text inert without rewriting real signed numeric metrics', () => {
    const out = toCsv([
      { name: '-1+2', correction: -1, rate: { rate: -0.25, den: 4 } },
      { name: '   =1+2', correction: 0, rate: { rate: null, den: 0 } },
      { name: '\tlabel', correction: 2, rate: { rate: 0.5, den: 2 } },
      { name: '＝1+2', correction: 0, rate: { rate: 0, den: 1 } },
    ]);
    expect(out).toBe(
      "name,correction,rate,rate_n\n'-1+2,-1,-25.0,4\n'   =1+2,0,,0\n'\tlabel,2,50.0,2\n'＝1+2,0,0.0,1\n",
    );
  });

  it('quotes CR and comma/semicolon separators and doubles quotes', () => {
    expect(toCsv([{ label: 'first\rsecond' }, { label: 'A;"B",C' }])).toBe('label\n"first\rsecond"\n"A;""B"",C"\n');
  });
});
