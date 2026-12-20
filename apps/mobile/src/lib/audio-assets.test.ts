import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import manifest from '../../assets/audio/manifest.json';
describe('original audio library', () => {
  it.each(Object.entries(manifest.cues))('verifies the packaged file for %s', (id, cue) => {
    const bytes = readFileSync(new URL('../../assets/audio/' + cue.file, import.meta.url));
    expect(cue.file).toBe(id + '.m4a');
    expect(bytes.length).toBe(cue.bytes);
    expect(bytes.subarray(4, 8).toString()).toBe('ftyp');
    expect(createHash('sha256').update(bytes).digest('hex').slice(0, 16)).toBe(cue.fileSha256);
  });
});

describe('competition soundtrack', () => {
  it('packages distinct ranked, solo and friend-room scores without exceeding the original music budget', () => {
    const { bgm_lobby, bgm_stage, bgm_solo, bgm_friends, bgm_results } = manifest.cues;
    const music = [bgm_lobby, bgm_stage, bgm_solo, bgm_friends, bgm_results];
    expect(new Set(music.map((track) => track.pcmSha256)).size).toBe(music.length);
    expect(bgm_stage.durationMs).toBeGreaterThanOrEqual(24_000);
    expect(bgm_solo.durationMs).toBeGreaterThanOrEqual(12_000);
    expect(bgm_friends.durationMs).toBeGreaterThanOrEqual(12_000);
    expect(bgm_results.durationMs).toBeGreaterThanOrEqual(6_000);
    expect(bgm_results.durationMs).toBeLessThanOrEqual(12_000);
    expect(music.reduce((sum, track) => sum + track.bytes, 0)).toBeLessThanOrEqual(403_442);
  });
});
