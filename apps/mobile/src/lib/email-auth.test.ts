import { describe, expect, it, vi } from 'vitest';
import { createEmailAuth, type AuthClient } from './email-auth';
import {
  emailErrorText,
  isEmailShaped,
  normalizeCode,
  completeCode,
  normalizeEmail,
  RESEND_SECONDS,
  waitSeconds,
} from './email-auth.logic';

const CODE = '123456';
const refusal = (code: string, message = code) => Object.assign(new Error(message), { code });
type User = { id: string; is_anonymous: boolean; email?: string };
type Session = { access_token: string; refresh_token: string; user: User };

/** The answers of Supabase Auth v2.201 that this flow depends on, as checked against a local server (ADR 0051). */
function server() {
  const users: User[] = [];
  const pending = new Map<string, string>();
  const sessionOf = (u: User): Session => ({ access_token: `a:${u.id}`, refresh_token: `r:${u.id}`, user: { ...u } });
  const client = () => {
    let session: Session | null = null;
    const me = () => users.find((u) => u.id === session?.user.id);
    const auth = {
      getSession: vi.fn(async () => ({ data: { session }, error: null })),
      getUser: vi.fn(async () => ({ data: { user: me() ?? null }, error: null })),
      refreshSession: vi.fn(async () => {
        session = sessionOf(me()!);
        return { data: { session }, error: null };
      }),
      setSession: vi.fn(async ({ access_token }: { access_token: string }) => {
        session = sessionOf(users.find((u) => `a:${u.id}` === access_token)!);
        return { data: { session }, error: null };
      }),
      signInAnonymously: vi.fn(async () => {
        const u = { id: `u${users.length + 1}`, is_anonymous: true };
        users.push(u);
        session = sessionOf(u);
        return { data: { session }, error: null };
      }),
      signInWithOtp: vi.fn(async ({ email, options }: { email: string; options: { shouldCreateUser: boolean } }) => {
        const known = users.some((u) => u.email === email);
        return { error: known || options.shouldCreateUser ? null : refusal('otp_disabled') };
      }),
      updateUser: vi.fn(async ({ email }: { email: string }) => {
        if (users.some((u) => u.email === email && u.id !== session?.user.id))
          return { error: refusal('email_exists') };
        pending.set(session!.user.id, email);
        return { error: null };
      }),
      verifyOtp: vi.fn(async ({ email, token, type }: { email: string; token: string; type: string }) => {
        const u =
          type === 'email_change'
            ? users.find((x) => pending.get(x.id) === email)
            : users.find((x) => x.email === email);
        if (!u || token !== CODE) return { error: refusal('otp_expired') };
        if (type === 'email_change') {
          pending.delete(u.id);
          Object.assign(u, { email, is_anonymous: false });
        }
        session = sessionOf(u);
        return { data: { session }, error: null };
      }),
    };
    return auth as typeof auth & AuthClient;
  };
  return { users, client };
}

async function sent(r: ReturnType<ReturnType<typeof createEmailAuth>['requestLink']>) {
  const out = await r;
  if (out.kind !== 'sent') throw new Error(out.kind);
  return out.ticket;
}

describe('email code sign-in (ADR 0051)', () => {
  it('binds the address to the guest on the same user id', async () => {
    const s = server();
    const main = s.client();
    await main.signInAnonymously();
    const auth = createEmailAuth(main, s.client);
    const ticket = await sent(auth.requestLink('dana@example.com'));
    await expect(auth.confirm(ticket, '000000')).rejects.toMatchObject({ code: 'otp_expired' });
    expect(s.users).toEqual([{ id: 'u1', is_anonymous: true }]);
    await auth.confirm(ticket, CODE);
    expect(s.users).toEqual([{ id: 'u1', is_anonymous: false, email: 'dana@example.com' }]);
    expect((await main.getSession()).data.session?.user.id).toBe('u1');
  });

  it('accepts a retry when the answer to the right code was lost', async () => {
    const s = server();
    const main = s.client();
    await main.signInAnonymously();
    const auth = createEmailAuth(main, s.client);
    const ticket = await sent(auth.requestLink('dana@example.com'));
    Object.assign(s.users[0]!, { email: 'dana@example.com', is_anonymous: false });
    // the used code is refused like a wrong one
    await auth.confirm(ticket, '000000');
    expect(main.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('never moves an address that another account has', async () => {
    const s = server();
    s.users.push({ id: 'owner', is_anonymous: false, email: 'dana@example.com' });
    const main = s.client();
    await main.signInAnonymously();
    const auth = createEmailAuth(main, s.client);
    expect(await auth.requestLink('dana@example.com')).toEqual({ kind: 'exists' });
    await auth.confirm(await sent(auth.requestSwitch('dana@example.com')), CODE);
    expect((await main.getSession()).data.session?.user.id).toBe('owner');
    expect(s.users[1]).toEqual({ id: 'u2', is_anonymous: true });
    await expect(auth.requestSwitch('nobody@example.com')).rejects.toMatchObject({ code: 'otp_disabled' });
  });

  it('signs in to a known address and never creates a user through signInWithOtp', async () => {
    const s = server();
    s.users.push({ id: 'owner', is_anonymous: false, email: 'dana@example.com' });
    const main = s.client();
    const auth = createEmailAuth(main, s.client);
    const ticket = await sent(auth.requestSignIn('dana@example.com'));
    expect(ticket.check).toBe('account');
    await auth.confirm(ticket, CODE);
    expect((await main.getSession()).data.session?.user.id).toBe('owner');
    expect(main.signInWithOtp).toHaveBeenCalledWith({
      email: 'dana@example.com',
      options: { shouldCreateUser: false },
    });
  });

  it('signs a new player in only after the code, and leaves an abandoned address free', async () => {
    const s = server();
    const main = s.client();
    const auth = createEmailAuth(main, s.client);
    expect((await sent(auth.requestSignIn('tpyo@example.com'))).check).toBe('new');
    // the corrected address uses the same draft
    const ticket = await sent(auth.requestSignIn('dana@example.com'));
    expect(s.users).toEqual([{ id: 'u1', is_anonymous: true }]);
    expect((await main.getSession()).data.session).toBeNull();
    await expect(auth.confirm(ticket, '000000')).rejects.toMatchObject({ code: 'otp_expired' });
    main.setSession.mockResolvedValueOnce({ data: { session: null }, error: refusal('offline') } as never);
    await expect(auth.confirm(ticket, CODE)).rejects.toMatchObject({ code: 'offline' });
    // the code is used up, the hand-over is not
    await auth.confirm(ticket, CODE);
    expect((await main.getSession()).data.session?.user).toMatchObject({ id: 'u1', email: 'dana@example.com' });

    const guest = s.client();
    await guest.signInAnonymously();
    expect((await createEmailAuth(guest, s.client).requestLink('tpyo@example.com')).kind).toBe('sent');
  });

  it('asks for a new code after the app was restarted', async () => {
    const s = server();
    const auth = createEmailAuth(s.client(), s.client);
    await expect(auth.confirm({ email: 'dana@example.com', check: 'new' }, CODE)).rejects.toMatchObject({
      code: 'otp_expired',
    });
  });
});

describe('email form input and wording', () => {
  it('cleans what a Chinese keyboard, autofill or a paste gives', () => {
    expect(normalizeEmail(' Dana＠Example．com ')).toBe('dana@example.com');
    expect(completeCode('12345678')).toBe(false);
    expect(completeCode('123456')).toBe(true);
    expect(completeCode('1234567')).toBe(false);
    expect(normalizeCode('１２３ 45678')).toBe('');
    expect(completeCode('001234')).toBe(true);
    expect(completeCode('12345')).toBe(false);
    expect(normalizeCode('１２３ 456')).toBe('123456');
    expect(normalizeCode('考考你驗證碼：123456')).toBe('123456');
  });

  it('catches an address that cannot work before a mail is sent', () => {
    for (const ok of ['dana@example.com', 'a.b+c@mail.example.com.tw']) expect(isEmailShaped(ok), ok).toBe(true);
    for (const bad of ['', 'dana', 'dana@', 'dana@example', 'dana@example.', 'a@b@c.com', 'dana@.com'])
      expect(isEmailShaped(bad), bad).toBe(false);
  });

  it('reads the wait from the refusal of the server', () => {
    const wait = (n: number) =>
      refusal('over_email_send_rate_limit', `For security purposes, you can only request this after ${n} seconds.`);
    expect(waitSeconds(wait(42))).toBe(42);
    expect(waitSeconds(wait(9999))).toBe(RESEND_SECONDS);
    // the whole project is out of mails: no known wait
    expect(waitSeconds(refusal('over_email_send_rate_limit', 'email rate limit exceeded'))).toBeNull();
    expect(waitSeconds(refusal('otp_expired'))).toBeNull();
  });

  it('never shows an English server message', () => {
    expect(emailErrorText(refusal('otp_expired', 'Token has expired or is invalid'))).toBe(
      '驗證碼不對，或已經過期了。',
    );
    const net = (status: number) => Object.assign(new Error('Failed'), { name: 'AuthRetryableFetchError', status });
    expect(emailErrorText(net(0))).toContain('網路');
    expect(emailErrorText(net(500))).not.toContain('網路');
    for (const e of [net(500), refusal('unexpected_failure', 'Error sending email'), new Error('x'), null])
      expect(emailErrorText(e)).toBe('現在沒辦法用 Email 登入，請稍後再試。');
  });
});
