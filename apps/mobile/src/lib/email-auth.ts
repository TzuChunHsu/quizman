/**
 * Email sign-in with a 6-digit code (ADR 0049). No password exists anywhere in this flow. Works on Supabase Auth clients
 * passed in, so email-auth.test.ts can drive it without a device.
 *
 * An address is stored on an account only after its code was entered. A new player therefore starts as a guest on a
 * separate draft client and gets the address the same way a guest binds one; signInWithOtp with user creation would
 * reserve the address for an account nobody can open when the code is never entered, and block binding it later.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export type AuthClient = Pick<
  SupabaseClient['auth'],
  | 'getSession'
  | 'getUser'
  | 'refreshSession'
  | 'setSession'
  | 'signInAnonymously'
  | 'signInWithOtp'
  | 'updateUser'
  | 'verifyOtp'
>;

/** A code that was sent, and the way it has to be checked. */
export type EmailTicket = { email: string; check: 'account' | 'link' | 'new' };
/** `exists`: the address belongs to another QuizMan account, so the player has to choose (guest rule 4). */
export type EmailRequest = { kind: 'sent'; ticket: EmailTicket } | { kind: 'exists' };

const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code;

export function createEmailAuth(main: AuthClient, openDraft: () => AuthClient) {
  let draft: AuthClient | null = null;

  /** Sends a code to an address that already has an account. False when there is none. */
  async function sendToAccount(email: string): Promise<boolean> {
    const { error } = await main.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (!error) return true;
    if (codeOf(error) === 'otp_disabled') return false;
    throw error;
  }

  /** Sends a code that puts the address on the account signed in on `client`. False when it is taken. */
  async function sendToAdd(client: AuthClient, email: string): Promise<boolean> {
    const { error } = await client.updateUser({ email });
    if (!error) return true;
    if (codeOf(error) === 'email_exists') return false;
    throw error;
  }

  async function sendToNewPlayer(email: string): Promise<boolean> {
    // one draft per attempt: a corrected address reuses it
    draft ??= openDraft();
    if (!(await draft.getSession()).data.session) {
      const { error } = await draft.signInAnonymously();
      if (error) throw error;
    }
    return sendToAdd(draft, email);
  }

  return {
    /** Binds the address to the guest signed in now, on the same user id. */
    async requestLink(email: string): Promise<EmailRequest> {
      return (await sendToAdd(main, email)) ? { kind: 'sent', ticket: { email, check: 'link' } } : { kind: 'exists' };
    },

    /** Signs in to the account of this address, or starts a new one. */
    async requestSignIn(email: string): Promise<EmailRequest> {
      if (await sendToAccount(email)) return { kind: 'sent', ticket: { email, check: 'account' } };
      return (await sendToNewPlayer(email)) ? { kind: 'sent', ticket: { email, check: 'new' } } : { kind: 'exists' };
    },

    /** Signs in to the account that already has this address; the caller keeps the guest. */
    async requestSwitch(email: string): Promise<EmailRequest> {
      if (await sendToAccount(email)) return { kind: 'sent', ticket: { email, check: 'account' } };
      throw Object.assign(new Error('no account has this address'), { code: 'otp_disabled' });
    },

    async confirm({ email, check }: EmailTicket, code: string): Promise<void> {
      if (check === 'account') {
        const { error } = await main.verifyOtp({ email, token: code, type: 'email' });
        if (error) throw error;
        return;
      }
      if (check === 'link') {
        const { error } = await main.verifyOtp({ email, token: code, type: 'email_change' });
        if (!error) return;
        // the answer to an earlier try may have been lost after the server bound the address
        const { data } = await main.getUser();
        if (data.user?.is_anonymous !== false || data.user.email !== email) throw error;
        const { error: refreshError } = await main.refreshSession();
        if (refreshError) throw refreshError;
        return;
      }
      if (!draft) throw Object.assign(new Error('the sign-in was restarted'), { code: 'otp_expired' });
      // a retry after a failed hand-over finds the code already used
      if ((await draft.getSession()).data.session?.user.is_anonymous !== false) {
        const { error } = await draft.verifyOtp({ email, token: code, type: 'email_change' });
        if (error) throw error;
      }
      const { session } = (await draft.getSession()).data;
      if (!session) throw new Error('no session after the code was accepted');
      const { error } = await main.setSession({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
      });
      if (error) throw error;
      draft = null;
    },
  };
}
