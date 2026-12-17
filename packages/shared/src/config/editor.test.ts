import { describe, expect, it } from 'vitest';
import { configEditorFields, setOverride } from './editor';
import type { ConfigValidationError } from './resolve';
import { deepMerge, flattenKeys, validateConfig } from './resolve';
import { DEFAULT_CONFIG } from './schema';

const fields = configEditorFields();
const issuesAt = (candidate: unknown, key: string) => {
  try {
    validateConfig(candidate);
    return [];
  } catch (e) {
    return (e as ConfigValidationError).issues.filter((i) => i.path === key && /too big|<=/i.test(i.message));
  }
};

describe('typed config editor fields (KI-CMS-01)', () => {
  it('covers every config key, directly or through its whole-JSON parent', () => {
    const keys = new Set(fields.map((f) => f.key));
    for (const k of flattenKeys(DEFAULT_CONFIG).filter((x) => x !== 'schemaVersion'))
      expect(keys.has(k) || [...keys].some((e) => k.startsWith(`${e}.`)), k).toBe(true);
  });

  it('every default fits its own field', () => {
    for (const f of fields) {
      if (f.default === null) continue; // optional key with no default
      if (f.kind === 'integer') expect(Number.isInteger(f.default), f.key).toBe(true);
      if (f.kind === 'integer' || f.kind === 'number') {
        if (f.min !== undefined) expect(f.default as number, f.key).toBeGreaterThanOrEqual(f.min);
        if (f.max !== undefined) expect(f.default as number, f.key).toBeLessThanOrEqual(f.max);
      }
      if (f.kind === 'boolean') expect(typeof f.default, f.key).toBe('boolean');
      if (f.kind === 'enum' || f.fixed) expect(f.choices, f.key).toContain(f.default);
      if (f.kind === 'string' && f.pattern) expect(new RegExp(f.pattern).test(f.default as string), f.key).toBe(true);
    }
  });

  it('the bounds a field shows are the bounds the server enforces', () => {
    const bounded = fields.filter((f) => f.kind === 'integer' && f.max !== undefined).slice(0, 40);
    expect(bounded.length).toBeGreaterThan(20);
    for (const f of bounded) {
      const set = (v: number) => deepMerge(structuredClone(DEFAULT_CONFIG), { [f.group]: setOverride({}, f.key, v) });
      // other rules may still reject a value (e.g. a stage quota must match questionsPerLevel), but never the bound
      expect(issuesAt(set(f.max!), f.key), f.key).toEqual([]);
      expect(issuesAt(set(f.max! + 1), f.key).length, f.key).toBeGreaterThan(0);
    }
  });

  it('a pinned key is marked fixed so the form never offers another value', () => {
    expect(fields.find((f) => f.key === 'credits.entryCost.RANKED')).toMatchObject({ fixed: true, choices: [0] });
  });

  it('setOverride sets nested keys and prunes empty parents on removal', () => {
    const o = setOverride({ maxLevel: 5 }, 'classic.revive.ad', true);
    expect(o).toEqual({ maxLevel: 5, revive: { ad: true } });
    expect(setOverride(o, 'classic.revive.ad', undefined)).toEqual({ maxLevel: 5 });
    // the input is never mutated
    expect(o).toEqual({ maxLevel: 5, revive: { ad: true } });
  });
});
