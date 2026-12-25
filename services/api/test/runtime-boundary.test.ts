import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM tool without type declarations
import { boundaryProblems, ROOT, scanFrom, WORKERS } from '../../../tools/deploy/runtime-boundary.mjs';

describe('Worker import graphs stay runnable in workerd', () => {
  for (const worker of WORKERS as string[])
    it(`${worker} reaches no Node.js-only code`, () => {
      expect(boundaryProblems(worker)).toEqual([]);
    });

  it('would have caught the 2026-12-11 quizman-api build failure', () => {
    // the old '@ka/db' entry re-exported the migration tools; scanning them must report the module-level path code
    const problems = (scanFrom as (f: string) => { file: string; reason: string }[])(
      `${ROOT as string}/packages/db/src/tooling.ts`,
    );
    expect(problems).toContainEqual(
      expect.objectContaining({ file: 'packages/db/src/migrate.ts', reason: expect.stringContaining('import.meta') }),
    );
  });

  it("the runtime entry of '@ka/db' exports no tooling", async () => {
    const db = await import('@ka/db');
    expect(Object.keys(db).sort()).toEqual(['ARRAY_TYPES', 'connect', 'postgres']);
  });
});
