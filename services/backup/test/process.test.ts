import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import { run } from '../container/backup.mjs';

describe('backup process helper', () => {
  it('a tool that exits without reading stdin is not an uncaught EPIPE', async () => {
    // 8 MiB is far beyond a pipe buffer, so the write is still pending when `true` exits
    for (let i = 0; i < 5; i++) {
      const r = await run('/bin', 'true', [], { stdin: 'x'.repeat(8 * 1024 * 1024) });
      expect(r.code).toBe(0);
    }
  });

  it('the exit code still decides a failure', async () => {
    const r = await run('/bin', 'false', []);
    expect(r.code).not.toBe(0);
  });
});
