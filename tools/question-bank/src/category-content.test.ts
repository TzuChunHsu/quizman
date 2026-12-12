import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCategoryBank } from '@ka/game-engine';
import { describe, expect, it } from 'vitest';

const dir = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../content/category-bank/categories');
const files = readdirSync(dir).filter((f) => f.endsWith('.json'));

describe('committed Category Survival drafts', () => {
  it('has at least 40 banks, each valid and named after its categoryId', () => {
    expect(files.length).toBeGreaterThanOrEqual(40);
    for (const f of files) {
      const bank = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { categoryId: string };
      const errors = validateCategoryBank(bank).filter((i) => i.level === 'error');
      expect(errors, f).toEqual([]);
      expect(bank.categoryId).toBe(basename(f, '.json'));
    }
  });

  it('keeps every AI draft unreviewed and unplayable', () => {
    for (const f of files) {
      const b = JSON.parse(readFileSync(join(dir, f), 'utf8')) as {
        status: string;
        reviewedBy: string | null;
        source: { kind: string };
        answers: unknown[];
        minPlayableAnswers: number;
      };
      expect(b.status, f).toBe('AI_DRAFT');
      expect(b.source.kind, f).toBe('AI_DRAFT');
      expect(b.reviewedBy, f).toBeNull();
      expect(b.answers.length, f).toBeGreaterThanOrEqual(b.minPlayableAnswers);
    }
  });
});
