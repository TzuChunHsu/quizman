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
