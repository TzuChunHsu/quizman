import { purchaseOutcomeUnknown } from './errors.logic';
import type { entryQuote, EntryQuote, createRun } from './solo';

export type Preview = { cost: number; balance: number | null };
type Attempt = { userId: string; advance: boolean; quote: EntryQuote; key: string; submitted: boolean };

// A result has no quote until the user chooses a specific action. A lost create
// response must replay the original key, even if the quote has since expired.
export function rematchActions(deps: {
  quote: typeof entryQuote;
  create: typeof createRun;
  now: () => number;
  key: () => string;
}) {
  let pending: Attempt | undefined;
  let busy = false;
  return async (input: {
    userId: string;
    advance: boolean;
    preview: Preview;
    request: Parameters<typeof entryQuote>[0];
    format?: Parameters<typeof createRun>[2];
    active: () => boolean;
  }) => {
    if (busy || !input.active()) return;
    busy = true;
    try {
      const prior = pending?.userId === input.userId ? pending : undefined;
      if (prior?.submitted && prior.advance !== input.advance) return { retry: prior.advance };
      const cached = prior?.advance === input.advance ? prior : undefined;
      const expired = !!cached && !cached.submitted && Date.parse(cached.quote.expiresAt) <= deps.now();
      if (!cached || expired) {
        const quote = await deps.quote(input.request);
        if (!input.active()) return;
        pending = { userId: input.userId, advance: input.advance, quote, key: deps.key(), submitted: false };
      } else pending = cached;
      const { quote, key } = pending;
      // Only another price needs a second tap. The balance on screen is often a little old (credits refill with time),
      // and the server refuses the quote itself when it is too low.
      if (!pending.submitted && input.preview.cost !== quote.cost)
        return { confirm: { cost: quote.cost, balance: quote.balance.free + quote.balance.reserve } };
      pending.submitted = true;
      try {
        const result = await deps.create(quote.quoteId, key, input.format);
        if (input.active()) return { runId: result.run.runId };
      } catch (error) {
        const failure = error as { status?: number; code?: string; details?: unknown };
        if (failure?.status && !purchaseOutcomeUnknown(failure.code ?? '', failure.status, failure.details))
          pending = undefined;
        throw error;
      }
    } finally {
      busy = false;
    }
  };
}
