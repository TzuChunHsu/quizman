import { describe, expect, it } from 'vitest';
import {
  frameAt,
  frameOffset,
  packStickers,
  safeAreaOf,
  sceneUri,
  spriteOf,
  stickerTray,
} from './cosmetic-scenes.logic';

const cdn = 'https://quizman-cdn.codegi.org';
const sha = (c: string) => c.repeat(64);

describe('cosmetic scenes', () => {
  it('builds scene pictures only from allowlisted content-addressed art', () => {
    const slot = { assetId: 'bg', name: 'x', art: { av: 'v', f: { full: sha('a') } } };
    expect(sceneUri('profile_background', slot, cdn)).toBe(`${cdn}/${sha('a')}.webp`);
    expect(sceneUri('profile_background', slot, 'https://evil.example')).toBeNull();
    expect(sceneUri('battle_background', undefined, cdn)).toBeNull();
  });
  it('clamps safe areas to sane values', () => {
    const s = safeAreaOf('profile_background', {
      av: 'v',
      f: {},
      render: { safeArea: { top: 2, bottom: -1, left: 0.1 } },
    });
    expect(s.top).toBe(0.45);
    expect(s.bottom).toBe(0);
    expect(s.left).toBe(0.1);
    expect(s.right).toBe(0.05);
  });
  it('needs both sheet and still for a sprite and reads the grid', () => {
    expect(
      spriteOf('answer_effect', { assetId: 'a', name: 'a', art: { av: 'v', f: { sprite: sha('b') } } }, cdn),
    ).toBeNull();
    const sp = spriteOf(
      'victory_animation',
      {
        assetId: 'a',
        name: 'a',
        art: {
          av: 'v',
          f: { sprite: sha('b'), static: sha('c') },
          render: { animation: { frames: 99, grid: { cols: 4, rows: 4 }, fps: 20 } },
        },
      },
      cdn,
    );
    expect(sp?.frames).toBe(16);
    expect(sp?.fps).toBe(20);
  });
  it('steps frames', () => {
    expect(frameOffset(5, 4)).toEqual({ col: 1, row: 1 });
    expect(frameAt(250, { frames: 12, fps: 24 })).toBe(6);
    expect(frameAt(10_000, { frames: 12, fps: 24 })).toBe(12);
  });
  it('maps pack stickers by id', () => {
    const out = packStickers(
      {
        assetId: 'p',
        name: 'p',
        art: {
          av: 'v',
          f: { sticker_clap_thumb: sha('d') },
          render: {
            stickers: [
              { id: 'clap', labelZh: '拍手' },
              { id: 'gg', labelZh: '好局' },
              { id: 'BAD!', labelZh: 'x' },
            ],
          },
        },
      },
      cdn,
    );
    expect(Object.keys(out)).toEqual(['clap']);
    expect(out.clap?.label).toBe('拍手');
  });
  it('puts every sticker of a pack on the tray, whatever it is called', () => {
    const ids = ['boba', 'chicken', 'gg', 'tofu', 'qqballs', 'full'];
    const tray = stickerTray(
      {
        assetId: 'p',
        name: 'p',
        art: {
          av: 'v',
          f: Object.fromEntries(ids.map((id, i) => [`sticker_${id}_thumb`, sha(String(i))])),
          render: { stickers: ids.map((id) => ({ id, labelZh: `貼圖${id}` })) },
        },
      },
      cdn,
    );
    expect(tray.gg?.label).toBe('貼圖gg');
    expect(new Set(Object.values(tray).map((x) => x.label)).size).toBe(6);
    expect(tray.surprised?.label).toBe('貼圖boba');
    expect(stickerTray(undefined, cdn)).toEqual({});
  });
});
