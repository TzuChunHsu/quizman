import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MUSIC_CREDITS } from './music-credits.logic';
import manifest from '../../assets/audio/manifest.json';
describe('audio library', () => {
  it.each(Object.entries(manifest.cues))('verifies the packaged file for %s', (id, cue) => {
    const bytes = readFileSync(new URL('../../assets/audio/' + cue.file, import.meta.url));
    expect(cue.file).toBe(id + '.m4a');
    expect(bytes.length).toBe(cue.bytes);
    expect(bytes.subarray(4, 8).toString()).toBe('ftyp');
    expect(createHash('sha256').update(bytes).digest('hex').slice(0, 16)).toBe(cue.fileSha256);
  });
});

describe('competition soundtrack', () => {
  const { bgm_lobby, bgm_stage, bgm_final, bgm_solo, bgm_friends, bgm_results } = manifest.cues;
  const music = { bgm_lobby, bgm_stage, bgm_final, bgm_solo, bgm_friends, bgm_results };
  it('packages a distinct score for every scene within the music budget (4 MB)', () => {
    const tracks = Object.values(music);
    expect(new Set(tracks.map((track) => track.pcmSha256)).size).toBe(tracks.length);
    for (const track of tracks) expect(track.durationMs).toBeGreaterThanOrEqual(30_000);
    expect(tracks.reduce((sum, track) => sum + track.bytes, 0)).toBeLessThanOrEqual(4_000_000);
  });
  it('credits every licensed track on the 音樂授權 screen', () => {
    expect(MUSIC_CREDITS.map(({ id, title }) => [id, title])).toEqual(
      Object.entries(music).map(([id, track]) => [id, track.title]),
    );
    for (const track of Object.values(music)) expect(track.license).toBe('CC BY 4.0');
  });
});
