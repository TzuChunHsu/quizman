import { expect, it, vi } from 'vitest';
import { rematchActions } from './rematch.logic';
import type { RunDto } from './types';

function fixture() {
  let now = 100;
  const offer = {
    quoteId: 'offer',
    cost: 1,
    payment: { fromFree: 1, fromReserve: 0 },
    balance: { free: 3, reserve: 1 },
    expiresAt: new Date(500).toISOString(),
  };
  const quote = vi.fn(async () => offer);
  const create = vi.fn(async () => ({ run: { runId: 'new' } as RunDto }));
  const start = rematchActions({ quote, create, now: () => now, key: () => 'same-key' });
  const input = {
    userId: 'user',
    request: { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' },
    format: 'TEN',
    advance: false,
    preview: { cost: 1, balance: 4 },
    active: () => true,
  } as const;
  return {
    quote,
    create,
    start,
    input,
    expire: () => {
      now = 600;
    },
  };
}
it('does no speculative work and accepts just one explicit tap, retaining the classic format', async () => {
  const { quote, create, start, input } = fixture();
  expect(quote).not.toHaveBeenCalled();
  const result = await Promise.all([start(input), start(input)]);
  expect(result).toEqual([{ runId: 'new' }, undefined]);
  expect(quote).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledWith('offer', 'same-key', 'TEN');
});
it('quotes only the chosen tier and waits for consent if the displayed price changed', async () => {
  const { quote, create, start, input } = fixture();
  const harder = {
    ...input,
    advance: true,
    format: undefined,
    request: { mode: 'TOPIC', answerMode: 'TEXT_ENTRY', topicId: 't', difficulty: 'HARD' },
  } as const;
  expect(await start({ ...harder, preview: { cost: 0, balance: 4 } })).toEqual({ confirm: input.preview });
  expect(quote).toHaveBeenCalledWith(harder.request);
  expect(create).not.toHaveBeenCalled();
  expect(await start(harder)).toEqual({ runId: 'new' });
  expect(quote).toHaveBeenCalledTimes(1);
});
it('starts on the first tap when only the balance on screen was old', async () => {
  const { quote, start, input } = fixture();
  expect(await start({ ...input, preview: { cost: 1, balance: 2 } })).toEqual({ runId: 'new' });
  expect(quote).toHaveBeenCalledTimes(1);
});
it('renews an expired unsubmitted offer before it is used', async () => {
  const { quote, create, start, input, expire } = fixture();
  await start({ ...input, preview: { cost: 0, balance: 4 } });
  expire();
  expect(await start(input)).toEqual({ runId: 'new' });
  expect(quote).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenCalledTimes(1);
});
it('replays an ambiguous create with the same quote and key even after expiry', async () => {
  const { quote, create, start, input, expire } = fixture();
  create.mockRejectedValueOnce(new Error('offline'));
  await expect(start(input)).rejects.toThrow('offline');
  expire();
  await start(input);
  expect(quote).toHaveBeenCalledTimes(1);
  expect(create.mock.calls).toEqual(Array(2).fill(['offer', 'same-key', 'TEN']));
});
it('does not create a run when leaving the result or changing accounts during a quote', async () => {
  const { create, start, input } = fixture();
  let active = true;
  const call = start({ ...input, active: () => active });
  active = false;
  await call;
  expect(create).not.toHaveBeenCalled();
});

it('keeps the key on an in-flight conflict and re-quotes after a definitive expiry', async () => {
  const { quote, create, start, input } = fixture();
  create
    .mockRejectedValueOnce({ status: 409, code: 'CONFLICT' })
    .mockRejectedValueOnce({ status: 410, code: 'QUOTE_EXPIRED' });
  await expect(start(input)).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(await start({ ...input, advance: true })).toEqual({ retry: false });
  await expect(start(input)).rejects.toMatchObject({ code: 'QUOTE_EXPIRED' });
  expect(quote).toHaveBeenCalledTimes(1);
  await start(input);
  expect(quote).toHaveBeenCalledTimes(2);
});
it('does not debit or cache a refused quote', async () => {
  const { quote, create, start, input } = fixture();
  quote.mockRejectedValueOnce({ status: 402, code: 'INSUFFICIENT_PLAY_CREDIT' });
  await expect(start(input)).rejects.toMatchObject({ code: 'INSUFFICIENT_PLAY_CREDIT' });
  expect(create).not.toHaveBeenCalled();
  await start(input);
  expect(quote).toHaveBeenCalledTimes(2);
});
