/**
 * Cloudflare Turnstile for the website's redemption form (ADR 0052): proof that a browser with a person in front of it
 * sent the form. A token is used once and belongs to our page; anything else, and any doubt, is a refusal.
 */
import { ApiError } from '@ka/shared';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const TURNSTILE_ACTION = 'redeem';

export interface HumanCheck {
  verify(token: string, ip: string | undefined): Promise<boolean>;
}

export function createTurnstile(opts: { secret: string; hostname: string; fetch?: typeof fetch }): HumanCheck {
  const send = opts.fetch ?? fetch;
  return {
    async verify(token, ip) {
      const body = new URLSearchParams({ secret: opts.secret, response: token, ...(ip ? { remoteip: ip } : {}) });
      const res = await send(VERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(5_000) }).catch(
        () => null,
      );
      const r = (await res?.json().catch(() => null)) as {
        success?: boolean;
        hostname?: string;
        action?: string;
      } | null;
      if (!r) throw new ApiError('FEATURE_UNAVAILABLE', 'the human check cannot be reached', { reason: 'CHECK_DOWN' });
      return r.success === true && r.hostname === opts.hostname && r.action === TURNSTILE_ACTION;
    },
  };
}
