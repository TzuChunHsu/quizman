import { describe, expect, it } from 'vitest';
import { fittingScene, stageSelection, setFittingItem } from './fitting-room';
import type { Wardrobe, WardrobeItem } from './experience';

const item = (itemId: string, type: string, owned: boolean): WardrobeItem => ({
  itemId,
  type,
  owned,
  name: itemId,
  rarity: 'common',
  assetId: itemId,
  isDefault: false,
  price: null,
  currency: null,
});
const demo: Wardrobe = {
  slots: ['avatar', 'title'],
  equipped: { avatar: 'original' },
  items: [item('original', 'avatar', true), item('locked', 'avatar', false), item('worn-title', 'title', true)],
  collection: { byType: [], sets: [] },
  presets: [],
  presetLimit: 0,
};

describe('fitting room', () => {
  it.each([
    ['avatar', 'identity'],
    ['frame', 'identity'],
    ['nameplate', 'identity'],
    ['title', 'identity'],
    ['profile_background', 'profile'],
    ['home_theme', 'home'],
    ['battle_background', 'battle'],
    ['vs_banner', 'versus'],
    ['answer_effect', 'answer'],
    ['victory_animation', 'victory'],
    ['emote_pack', 'stickers'],
  ])('gives %s a preview scene', (slot, scene) => {
    expect(fittingScene(slot)).toBe(scene);
  });

  it('distinguishes a local locked preview from the equipped item', () => {
    expect(stageSelection(demo, 'avatar', { avatar: 'locked' })).toMatchObject({
      item: { itemId: 'locked' },
      state: 'locked',
    });
    expect(stageSelection(demo, 'avatar', {})).toMatchObject({
      item: { itemId: 'original' },
      state: 'equipped',
    });
  });

  it('rejects cross-slot writes and clears a preview when the worn item is picked again', () => {
    const trying = { avatar: 'locked', title: 'worn-title' };
    expect(setFittingItem(demo, trying, 'avatar', 'worn-title')).toBe(trying);
    expect(setFittingItem(demo, trying, 'avatar', 'original')).toEqual({ title: 'worn-title' });
    expect(setFittingItem(demo, trying, 'avatar', null)).toEqual({ avatar: null, title: 'worn-title' });
  });
});
