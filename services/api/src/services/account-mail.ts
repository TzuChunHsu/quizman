/**
 * Mail to a player about the account (ADR 0050), sent through the Worker's Cloudflare Email Sending binding. The address
 * comes from the verified session token and is never stored or logged. Same look as the code mail that Supabase Auth
 * sends (supabase/templates/email-code.html); the picture is served by the website (quizmanWeb repository).
 */
import { STUDIO_CONTACT } from '@ka/shared';

export const MAIL_SENDER = { email: 'noreply@mail.codegi.org', name: '考考你' } as const;
const PICTURE = 'https://quizman.codegi.org/assets/mail/account-mail.jpg';

export interface AccountMail {
  to: string;
  from: { email: string; name: string };
  replyTo: string;
  subject: string;
  html: string;
  text: string;
}

/** The part of Cloudflare's `send_email` binding used here. */
export interface MailBinding {
  send(message: AccountMail): Promise<unknown>;
}

const METHODS: Readonly<Record<string, string>> = {
  google: 'Google 帳號',
  apple: 'Apple 帳號',
  facebook: 'Facebook 帳號',
  email: 'Email',
};

/** 1 月 15 日 04:26, Taipei. */
export function taipeiMinute(iso: string): string {
  const t = new Date(Date.parse(iso) + 8 * 3_600_000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${t.getUTCMonth() + 1} 月 ${t.getUTCDate()} 日 ${two(t.getUTCHours())}:${two(t.getUTCMinutes())}`;
}

/** After a player asked for the account to be deleted: until when and how to get it back, and whom to ask. */
export function deletionMail(to: string, restoreUntil: string, providers: readonly string[] = []): AccountMail {
  const until = taipeiMinute(restoreUntil);
  const known = providers.map((p) => METHODS[p]).filter((x) => x !== undefined);
  const method = known.length ? `原本的 ${known.join('或 ')}` : '原本的登入方式';
  const lines = {
    title: '帳號已經停用',
    deadline: '最晚恢復時間',
    restore: `在這之前用${method}登入，就能恢復帳號。`,
    after: '過了這個時間，進度、收藏和登入資料會永久刪除，無法復原。交易紀錄依法保留去識別化資料。',
    help: '不是你本人操作，或需要幫忙？寫信給客服：',
  };
  const mail = STUDIO_CONTACT.email;
  return {
    to,
    from: { ...MAIL_SENDER },
    replyTo: mail,
    subject: `你的考考你帳號將在 ${until} 刪除`,
    text: `${lines.title}

${lines.deadline}：${until}
${lines.restore}

${lines.after}

${lines.help}${mail}

考考你
`,
    html: `<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="dark" />
<meta name="supported-color-schemes" content="dark" />
<title>${lines.title}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #142a82" bgcolor="#142a82">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#142a82" style="background-color: #142a82">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: 480px; font-family: 'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', sans-serif">
<tr><td align="center" style="font-size: 32px; line-height: 0; font-weight: 900; color: #ffffff"><img src="${PICTURE}" width="480" alt="考考你" style="display: block; width: 100%; max-width: 480px; height: auto; border: 0; line-height: 64px" /></td></tr>
<tr><td style="padding: 0 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#1f43b4" style="background-color: #1f43b4; border: 3px solid #ffd24a; border-bottom: 9px solid #c98413; border-radius: 10px">
<tr><td align="center" style="padding: 24px 20px 0; font-size: 24px; line-height: 32px; font-weight: 900; color: #ffffff">${lines.title}</td></tr>
<tr><td align="center" style="padding: 14px 20px 0; font-size: 15px; line-height: 22px; font-weight: 700; color: #cedaff">${lines.deadline}</td></tr>
<tr><td style="padding: 6px 20px 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="#0b1b5e" style="padding: 14px 8px; background-color: #0b1b5e; border-bottom: 4px solid #4a78ec; border-radius: 8px; font-size: 26px; line-height: 36px; font-weight: 900; color: #ffd24a">${until}</td></tr></table>
</td></tr>
<tr><td align="center" style="padding: 14px 20px 0; font-size: 17px; line-height: 28px; font-weight: 700; color: #ffffff">${lines.restore.replace('登入，', '登入，<br />')}</td></tr>
<tr><td align="center" style="padding: 12px 20px 24px; font-size: 15px; line-height: 25px; color: #cedaff">${lines.after}</td></tr>
</table>
</td></tr>
<tr><td align="center" style="padding: 20px 24px 36px; font-size: 15px; line-height: 25px; color: #cedaff">${lines.help}<br /><a href="mailto:${mail}" style="color: #ffd24a; font-weight: 700; text-decoration: underline">${mail}</a></td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`,
  };
}

/** Cloudflare's codes for trouble that may be over a moment later. */
const RETRY = new Set(['E_RATE_LIMIT_EXCEEDED', 'E_DELIVERY_FAILED', 'E_INTERNAL_SERVER_ERROR', 'TIMEOUT']);
const codeOf = (e: unknown) => String((e as { code?: unknown } | null)?.code ?? 'UNKNOWN');

/**
 * Sends one mail, with one more try when the first failed for a passing reason. Never throws: the account action it tells
 * about is already done. The log gets the code of the failure only.
 */
export async function sendAccountMail(
  binding: MailBinding,
  mail: AccountMail,
  log: (level: 'warn', msg: string, fields: Record<string, unknown>) => void,
  opts: { timeoutMs?: number; waitMs?: number } = {},
): Promise<boolean> {
  for (let attempt = 1; ; attempt++) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        binding.send(mail),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })),
            opts.timeoutMs ?? 4000,
          );
        }),
      ]);
      return true;
    } catch (e) {
      const code = codeOf(e);
      if (attempt === 1 && RETRY.has(code)) {
        await new Promise((r) => setTimeout(r, opts.waitMs ?? 400));
        continue;
      }
      log('warn', 'account mail not sent', { code });
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
