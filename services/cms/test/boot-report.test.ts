import { describe, expect, it } from 'vitest';
import { scrub, stageLogLines, summarize, type BootReport } from '../src/boot-report';
import { BOOT_DIGEST, BOOT_SCRIPT } from '../src/boot-script.generated';

const base: BootReport = {
  version: 1,
  bootId: 'b1',
  startedAt: '2026-12-12T00:03:42.000Z',
  state: 'failed',
  phase: 'bootstrap',
  stages: [
    { stage: 'cms_db_ca', status: 'pass' },
    { stage: 'cms_db_dns', status: 'pass' },
    { stage: 'cms_db_tcp', status: 'pass' },
    { stage: 'cms_db_tls', status: 'fail', code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', message: 'unable to verify' },
  ],
  bootstrap: {
    phase: 'cli_init',
    exitCode: 1,
    signal: null,
    seconds: 22,
    error: 'Error: unable to verify the first certificate',
    errorCode: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    lines: [],
  },
  directusTables: null,
};

describe('boot report', () => {
  it('names the first failing database stage and how Directus ended', () => {
    expect(summarize(base)).toBe(
      '資料庫檢查在「TLS 與憑證驗證」失敗：UNABLE_TO_VERIFY_LEAF_SIGNATURE unable to verify；' +
        'Directus bootstrap 在「載入 CLI、查詢資料庫是否已安裝（isInstalled，在 bootstrap 重試之前）」以代碼 1 退出（22 秒）：' +
        'UNABLE_TO_VERIFY_LEAF_SIGNATURE Error: unable to verify the first certificate',
    );
  });

  it('says Directus failed by itself when every database stage passed (the R2 case on an installed database)', () => {
    const r: BootReport = {
      ...base,
      stages: base.stages.slice(0, 3),
      bootstrap: { ...base.bootstrap, errorCode: 'SignatureDoesNotMatch', error: 'Failed to sync extensions' },
    };
    expect(summarize(r)).toMatch(
      /^Directus bootstrap 在「載入 CLI.*以代碼 1 退出（22 秒）：SignatureDoesNotMatch Failed to sync/,
    );
  });

  it('removes every secret value, also inside output lines', () => {
    const secret = 'pw"with\\quotes-123';
    const r = scrub({ ...base, bootstrap: { ...base.bootstrap, lines: [`password=${secret}`] } }, [secret, 'abc']);
    expect(JSON.stringify(r)).not.toContain('with\\\\quotes');
    expect(r.bootstrap.lines[0]).toBe('password=[redacted]');
  });

  it('gives one log line per stage, named after the stage', () => {
    expect(stageLogLines(base).map((l) => l.event)).toEqual(['cms_db_ca', 'cms_db_dns', 'cms_db_tcp', 'cms_db_tls']);
    expect(stageLogLines(base)[3]).toMatchObject({
      bootId: 'b1',
      status: 'fail',
      code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    });
  });

  it('embeds the boot supervisor that is in the repository', async () => {
    const { readFile } = await import('node:fs/promises');
    const { createHash } = await import('node:crypto');
    const source = await readFile(new URL('../container/boot.cjs', import.meta.url), 'utf8');
    expect(BOOT_SCRIPT).toBe(source);
    expect(BOOT_DIGEST).toBe(createHash('sha256').update(source).digest('hex'));
  });
});
