import { describe, expect, it } from 'vitest';
import { bundledArt } from './cosmetics-bundled';
import {
  artBase,
  artUrl,
  devArtBase,
  equippedPrefetchUrls,
  frameOpening,
  isArtType,
  listPrefetchUrls,
  lookItemIds,
  outfitsFromLooks,
  mayPrefetch,
  MAX_EQUIPPED_PREFETCH,
  nameplateSlices,
  pickArt,
  plateWindow,
  type CosmeticArt,
} from './cosmetics.logic';

const cdn = 'https://quizman-cdn.codegi.org';
const sha = (c: string) => c.repeat(64);
const art = (f: Record<string, string>, render?: Record<string, unknown>): CosmeticArt => ({
  av: '00000000-0000-4000-8000-000000000001',
  f,
  ...(render ? { render } : {}),
});

describe('cosmetic art resolution (ASSET-12)', () => {
  it('builds content-addressed URLs only on an https allowlisted host with a 64-hex hash', () => {
    expect(artUrl(cdn, sha('a'))).toBe(`${cdn}/${sha('a')}.webp`);
    expect(artUrl(`${cdn}/`, sha('a'))).toBe(`${cdn}/${sha('a')}.webp`);
    expect(artUrl('http://quizman-cdn.codegi.org', sha('a'))).toBeNull();
    expect(artUrl('https://evil.example.com', sha('a'))).toBeNull();
    expect(artUrl('https://quizman-cdn.codegi.org.evil.example', sha('a'))).toBeNull();
    expect(artUrl(`${cdn}?signed=1`, sha('a'))).toBeNull();
    expect(artUrl('https://user:pw@quizman-cdn.codegi.org', sha('a'))).toBeNull();
    expect(artUrl('https://quizman-cdn.codegi.org:8443', sha('a'))).toBeNull();
    expect(artUrl(cdn, 'A'.repeat(64))).toBeNull();
    expect(artUrl(cdn, '../../secret')).toBeNull();
    expect(artUrl(undefined, sha('a'))).toBeNull();
    expect(artBase('not a url')).toBeNull();
  });

  it('accepts a local development base only when the debug build names exactly that base', () => {
    const dev = 'http://10.0.2.2:8797/dev-cosmetics';
    expect(devArtBase(dev, null)).toBeNull();
    expect(devArtBase(`${dev}/`, dev)).toBe(dev);
    expect(devArtBase('http://10.0.2.2:8797/other', dev)).toBeNull();
    expect(devArtBase('http://evil.example/dev-cosmetics', dev)).toBeNull();
    // tests run without __DEV__ and without the variable: the allowlist is unchanged
    expect(artUrl(dev, sha('a'))).toBeNull();
  });

  it('picks the largest variant sent for a use and ignores unknown variants', () => {
    const a = art({ icon: sha('1'), thumb: sha('2'), mystery: sha('3') });
    expect(pickArt('avatar', 'list', a, cdn)?.variant).toBe('thumb');
    expect(pickArt('avatar', 'list', a, cdn, 'icon')?.variant).toBe('icon');
    expect(pickArt('avatar', 'match', a, cdn)?.variant).toBe('icon');
    expect(pickArt('avatar', 'detail', a, cdn)).toBeNull();
    expect(pickArt('avatar', 'list', a, 'https://elsewhere.example')).toBeNull();
    expect(pickArt('avatar', 'list', undefined, cdn)).toBeNull();
  });

  it('draws only the types the app supports', () => {
    expect(isArtType('avatar')).toBe(true);
    expect(isArtType('title')).toBe(true);
    // operations-ready §5: the scene and animation types are drawn too
    expect(isArtType('profile_background')).toBe(true);
    expect(isArtType('victory_animation')).toBe(true);
    // unknown types are never drawn
    expect(isArtType('hologram')).toBe(false);
  });
});

describe('download policy (§6.3)', () => {
  it('fetches ahead only when the server allows it, the player turned it on, and low-data mode is off', () => {
    expect(mayPrefetch({ serverAllows: true, prefetchArt: true })).toBe(true);
    expect(mayPrefetch({ serverAllows: true })).toBe(false);
    expect(mayPrefetch({ serverAllows: false, prefetchArt: true })).toBe(false);
    expect(mayPrefetch({ serverAllows: true, prefetchArt: true, lowDataMode: true })).toBe(false);
  });

  it('prefetches at most six equipped files and only list pictures of the next page', () => {
    const many = art({ thumb: sha('1'), slice_left: sha('2'), slice_mid: sha('3'), slice_right: sha('4') });
    const urls = equippedPrefetchUrls({
      cdn,
      avatar: { assetId: 'avatar-a', name: 'a', art: art({ thumb: sha('5'), icon: sha('6') }) },
      frame: { assetId: 'frame-a', name: 'f', art: art({ thumb: sha('7') }) },
      nameplate: { assetId: 'nameplate-a', name: 'n', art: many },
      title: { assetId: 'title-a', name: 't', art: art({ icon_small: sha('8') }) },
    });
    expect(urls.length).toBe(MAX_EQUIPPED_PREFETCH);
    expect(urls).not.toContain(`${cdn}/${sha('6')}.webp`); // the icon is a list/match variant, not equipped
    expect(equippedPrefetchUrls({ avatar: { assetId: 'avatar-a', name: 'a', art: art({ thumb: sha('5') }) } })).toEqual(
      [],
    );
    expect(
      listPrefetchUrls(
        [
          { type: 'avatar', art: art({ thumb: sha('1') }) },
          { type: 'profile_background', art: art({ thumb: sha('2') }) },
          { type: 'hologram', art: art({ thumb: sha('3') }) },
          { type: 'avatar' },
        ],
        cdn,
      ),
    ).toEqual([`${cdn}/${sha('1')}.webp`, `${cdn}/${sha('2')}.webp`]);
  });
});

describe('bundled defaults (§9)', () => {
  it('prefers a bundled file for the first variant it has', () => {
    const table = { 'avatar-default': { thumb: 7 } };
    expect(bundledArt('avatar-default', ['thumb', 'icon'], table)).toBe(7);
    expect(bundledArt('avatar-default', ['full'], table)).toBeNull();
    expect(bundledArt(undefined, ['thumb'], table)).toBeNull();
    expect(bundledArt('avatar-default', ['thumb'])).toBeNull();
  });
});

describe('titles (ASSET-15, first enabled type)', () => {
  it('the equipped title uses icon_small and the shop detail uses icon', () => {
    const a = art({ icon_small: sha('1'), icon: sha('2') });
    expect(pickArt('title', 'equipped', a, cdn)).toEqual({ variant: 'icon_small', uri: `${cdn}/${sha('1')}.webp` });
    expect(pickArt('title', 'detail', a, cdn)).toEqual({ variant: 'icon', uri: `${cdn}/${sha('2')}.webp` });
    expect(pickArt('title', 'list', a, cdn)?.variant).toBe('icon_small');
  });
  it('a title without art, or from another host, draws no icon', () => {
    expect(pickArt('title', 'equipped', undefined, cdn)).toBeNull();
    expect(pickArt('title', 'equipped', art({ icon_small: sha('1') }), 'https://example.com')).toBeNull();
  });
});

describe('opponent outfits from room looks', () => {
  const players = [
    { userId: 'me', looks: { avatar: 'my-av' } },
    { userId: 'b', looks: { avatar: 'av-2', frame: 'fr-1', title: 'BAD ID' } },
    { userId: 'c', looks: { avatar: 'av-2', emote_pack: 'ep-1' } },
    { userId: 'd' },
  ];

  it('asks only for valid items the other players wear, sorted and unique', () => {
    expect(lookItemIds(players, 'me')).toEqual(['av-2', 'ep-1', 'fr-1']);
    expect(lookItemIds([], 'me')).toEqual([]);
  });

  it('resolves the opponent victory animation for a head-to-head review only', () => {
    const rival = { userId: 'r', looks: { victory_animation: 'win-a' } };
    const pair = [players[0]!, rival];
    expect(lookItemIds(pair, 'me')).toEqual(['win-a']);
    expect(lookItemIds([...pair, { userId: 'other' }], 'me')).toEqual([]);
    expect(
      outfitsFromLooks(
        pair,
        { items: { 'win-a': { type: 'victory_animation', name: '勝利', assetId: 'win-a' } } },
        'me',
      ).get('r')?.victory_animation?.itemId,
    ).toBe('win-a');
  });

  it('ignores stale rival answer effects even in head-to-head play', () => {
    const rival = { userId: 'r', looks: { answer_effect: 'spark-r', frame: undefined } };
    const pair = [players[0]!, rival];
    const response = { items: { 'spark-r': { type: 'answer_effect', name: '競技火花', assetId: 'spark-r' } } };
    expect(lookItemIds(pair, 'me')).toEqual([]);
    expect(outfitsFromLooks(pair, response, 'me').get('r')?.answer_effect?.itemId).toBeUndefined();
    expect(lookItemIds([...pair, { userId: 'other' }], 'me')).toEqual([]);
  });

  it('stays inside the look endpoint cap in a full friend room while retaining every identity', () => {
    const full = Array.from({ length: 12 }, (_, i) => ({
      userId: `p${i}`,
      looks: {
        avatar: `avatar-${i}`,
        frame: `frame-${i}`,
        nameplate: `plate-${i}`,
        title: `title-${i}`,
        emote_pack: `emote-${i}`,
        tug_pet: `pet-${i}`,
        answer_effect: `effect-${i}`,
      },
    }));
    const ids = lookItemIds(full, 'p0');
    expect(ids.length).toBe(64);
    for (let i = 1; i < 12; i++) expect(ids).toContain(`avatar-${i}`);
    expect(ids.some((id) => id.startsWith('effect-'))).toBe(false);
  });

  it('builds each opponent outfit from resolved items whose type matches the slot', () => {
    const res = {
      cdn,
      items: {
        'av-2': { type: 'avatar', name: '小狗', assetId: 'av-2' },
        'fr-1': { type: 'title', name: '錯的類型', assetId: 'fr-1' },
        'ep-1': { type: 'emote_pack', name: '貼圖', assetId: 'ep-1' },
      },
    };
    const out = outfitsFromLooks(players, res, 'me');
    expect(out.has('me')).toBe(false);
    expect(out.has('d')).toBe(false);
    expect(out.get('b')).toEqual({ avatar: { itemId: 'av-2', assetId: 'av-2', name: '小狗' }, cdn });
    expect(out.get('c')?.emote_pack?.itemId).toBe('ep-1');
    expect(outfitsFromLooks(players, undefined, 'me').size).toBe(0);
  });
});

describe('render parameters', () => {
  it('come from the art, with the registry values as defaults', () => {
    expect(frameOpening(art({}, { holeRadiusRatio: 0.4 }))).toBeCloseTo(0.8);
    expect(frameOpening(art({}, { holeRadiusRatio: 'x' }))).toBe(0.78125);
    const slices = { slice_left: sha('1'), slice_mid: sha('2'), slice_right: sha('3') };
    const s = nameplateSlices(art(slices), cdn, 24)!;
    expect(s.leftWidth).toBe(28);
    expect(s.rightWidth).toBe(16);
    expect(s.colour).toBe('#F8FAFC');
    const custom = nameplateSlices(art(slices, { nineSlice: { left: 120, nameColour: '#112233' } }), cdn, 240)!;
    expect(custom.leftWidth).toBe(120);
    expect(custom.colour).toBe('#112233');
    expect(nameplateSlices(art({ slice_left: sha('1') }), cdn, 24)).toBeNull();
  });
});

describe('nameplate shop safe image area', () => {
  it('fills the thumbnail using only the central 60 percent of the legacy art height', () => {
    const window = plateWindow(160, 76, 0.66, 0.2);
    expect(-window.top / window.height).toBeGreaterThanOrEqual(0.2 - 1e-6);
    expect((76 - window.top) / window.height).toBeLessThanOrEqual(0.8 + 1e-6);
    expect(window.left).toBeLessThanOrEqual(0);
    expect(window.left + window.width).toBeGreaterThanOrEqual(160);
  });
});
