import { describe, expect, it } from 'vitest';
import { deletionMail, MAIL_SENDER, sendAccountMail, taipeiMinute } from '../src/services/account-mail';

const mail = () => deletionMail('p@example.test', '2027-01-14T20:26:00.000Z', ['google']);

describe('the mail about a deleted account', () => {
  it('names the date in Taipei and the sign-in method, or neither method nor junk when it is unknown', () => {
    expect(taipeiMinute('2026-12-31T16:05:00.000Z')).toBe('1 月 1 日 00:05');
    expect(mail().subject).toBe('你的考考你帳號將在 1 月 15 日 04:26 刪除');
    expect(mail().text).toContain('用原本的 Google 帳號登入');
    expect(deletionMail('p@example.test', '2027-01-14T20:26:00.000Z', ['<b>']).html).toContain('用原本的登入方式登入');
  });

  it('comes from the one address the Worker may send from', async () => {
    const { readFileSync } = await import('node:fs');
    const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
    expect(toml).toContain(`allowed_sender_addresses = ["${MAIL_SENDER.email}"]`);
  });
});

describe('sending', () => {
  const run = async (codes: (string | null)[]) => {
    const logs: unknown[] = [];
    let calls = 0;
    const ok = await sendAccountMail(
      {
        send: async () => {
          const code = codes[calls++];
          if (code === 'HANG') await new Promise(() => {});
          if (code) throw Object.assign(new Error('p@example.test'), { code });
        },
      },
      mail(),
      (_level, msg, fields) => void logs.push({ msg, ...fields }),
      { timeoutMs: 20, waitMs: 1 },
    );
    return { ok, calls, logs };
  };

  it('tries once more after a passing failure', async () => {
    expect(await run([null])).toEqual({ ok: true, calls: 1, logs: [] });
    expect(await run(['E_DELIVERY_FAILED', null])).toEqual({ ok: true, calls: 2, logs: [] });
    expect(await run(['HANG', null])).toEqual({ ok: true, calls: 2, logs: [] });
  });

  it('gives up without throwing, and logs the code only', async () => {
    const lost = (code: string) => [{ msg: 'account mail not sent', code }];
    expect(await run(['HANG', 'HANG'])).toEqual({ ok: false, calls: 2, logs: lost('TIMEOUT') });
    expect(await run(['E_SENDER_NOT_VERIFIED'])).toEqual({
      ok: false,
      calls: 1,
      logs: lost('E_SENDER_NOT_VERIFIED'),
    });
  });
});
