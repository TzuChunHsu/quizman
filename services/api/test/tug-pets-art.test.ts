import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BUNDLED_TUG_PETS } from '@ka/shared';
import { expect, it } from 'vitest';

it('the tug-of-war animals a release may sell without a CMS picture are exactly the ones drawn in the app', () => {
  const art = readFileSync(resolve(__dirname, '../../../apps/mobile/src/lib/tug-pets-art.ts'), 'utf8');
  const drawn = [...art.matchAll(/^ {2}'(tug_pet-[a-z-]+)': \{/gm)].map((m) => m[1]!);
  expect(drawn.sort()).toEqual([...BUNDLED_TUG_PETS].sort());
});
