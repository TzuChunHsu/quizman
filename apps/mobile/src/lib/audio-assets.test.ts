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

describe('stage refresh background music', () => {
  it('gives the stage room to build and keeps the post-match loop short within the music budget', () => {
    const { bgm_lobby, bgm_stage, bgm_results } = manifest.cues;
    expect(bgm_lobby.durationMs).toBeGreaterThanOrEqual(18_000);
    expect(bgm_stage.durationMs).toBeGreaterThanOrEqual(24_000);
    expect(bgm_results.durationMs).toBeGreaterThanOrEqual(6_000);
    expect(bgm_results.durationMs).toBeLessThanOrEqual(12_000);
    expect(bgm_lobby.bytes + bgm_stage.bytes + bgm_results.bytes).toBeLessThanOrEqual(403_442);
  });
});
