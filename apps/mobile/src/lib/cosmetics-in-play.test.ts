/**
 * Everything the shop sells has to show up in play, not only in the try-on. Two types were lost once when the stage was
 * rebuilt, and no other test noticed; this one reads the play screens for the call that draws each type.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const root = join(__dirname, '../..');
const read = (dir: string): string =>
  readdirSync(join(root, dir), { withFileTypes: true })
    .filter((f) => f.isDirectory() || f.name.endsWith('.tsx'))
    .map((f) => (f.isDirectory() ? read(join(dir, f.name)) : readFileSync(join(root, dir, f.name), 'utf8')))
    .join('\n');
const play = read('app/match') + read('app/run');
const parts = readdirSync(join(root, 'src/components'))
  .filter((f) => f.endsWith('.tsx') && !/FittingRoom|store-cards|BannerPreview/.test(f))
  .map((f) => readFileSync(join(root, 'src/components', f), 'utf8'))
  .join('\n');

it.each([
  ['battle_background', play, /sceneUri\('battle_background'|useEquippedScene\('battle_background'/],
  ['vs_banner', parts, /useEquippedScene\('vs_banner'\)/],
  ['answer_effect', parts, /useEquippedSprite\('answer_effect'\)/],
  ['victory_animation', parts, /useEquippedSprite\('victory_animation'\)/],
  ['emote_pack', parts, /packStickers\(e\?\.emote_pack/],
])('%s is drawn during a game', (_type, source, call) => {
  expect(source).toMatch(call);
});

it('plays the answer effect in every mode with right answers', () => {
  for (const file of ['battle-question', 'duel', 'survival'])
    expect(readFileSync(join(root, `src/components/${file}.tsx`), 'utf8')).toContain('<CorrectBurst');
});
