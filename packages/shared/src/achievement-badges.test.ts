import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { ACHIEVEMENTS } from './achievements';

type BadgeLook = (a: { id: string; category: string; rarity: string }) => string;

/** The app's own rule. Its tsconfig needs Expo, which is not installed here, so the one file is compiled alone. */
async function appBadgeLook(): Promise<BadgeLook> {
  const file = resolve(import.meta.dirname, '../../../apps/mobile/src/lib/badge.logic.ts');
  const js = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = (await import(`data:text/javascript,${encodeURIComponent(js)}`)) as { badgeLook: BadgeLook };
  return mod.badgeLook;
}

it('gives every achievement a badge of its own', async () => {
  const badgeLook = await appBadgeLook();
  const looks = new Map<string, string>();
  for (const a of ACHIEVEMENTS) {
    const look = badgeLook(a);
    expect(looks.get(look), `${a.id} looks like ${looks.get(look)}`).toBeUndefined();
    looks.set(look, a.id);
  }
  expect(looks.size).toBe(ACHIEVEMENTS.length);
});
