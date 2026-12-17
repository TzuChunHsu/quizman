import { describe, expect, it } from 'vitest';
import { activeRunIdFrom, apiErrorText, purchaseOutcomeUnknown } from './errors.logic';

describe('API error text', () => {
  it('never shows the server message; maps codes and the activity-lock conflict', () => {
    expect(apiErrorText('CONFLICT', { reason: 'ACTIVITY_LOCKED' })).toBe(
      '你已經在其他房間、排位佇列或對戰中，請先離開再試。',
    );
    expect(apiErrorText('CONFLICT', { revision: 3 })).toBe('資料已更新，請重新整理後再試。');
    expect(apiErrorText('ROOM_FULL')).toBe('房間已滿。');
    expect(apiErrorText('FEATURE_UNAVAILABLE')).toBe('這個功能還沒開放。');
    expect(apiErrorText('BOARD_REMOVED')).toContain('主題進度');
    expect(apiErrorText('COOLDOWN')).toContain('冷卻');
    expect(apiErrorText('FORBIDDEN', { reason: 'INVITE_EXPIRED' })).toMatch(/邀請連結已過期/);
    expect(apiErrorText('SOMETHING_NEW')).toBe('操作無法完成，請稍後再試（SOMETHING_NEW）。');
  });
});

describe('active run hand-back', () => {
  it('returns the run id only for ACTIVE_RUN_EXISTS with a string id', () => {
    expect(activeRunIdFrom('ACTIVE_RUN_EXISTS', { runId: 'r1' })).toBe('r1');
    expect(activeRunIdFrom('ACTIVE_RUN_EXISTS', {})).toBeNull();
    expect(activeRunIdFrom('ACTIVE_RUN_EXISTS', { runId: 3 })).toBeNull();
    expect(activeRunIdFrom('CONFLICT', { runId: 'r1' })).toBeNull();
  });
});

describe('purchase outcome', () => {
  it('keeps the idempotency key when the result is unknown', () => {
    expect(purchaseOutcomeUnknown('NETWORK', 0)).toBe(true);
    expect(purchaseOutcomeUnknown('NETWORK', 502)).toBe(true);
    expect(purchaseOutcomeUnknown('INTERNAL', 500)).toBe(true);
    expect(purchaseOutcomeUnknown('TEMPORARY_UNAVAILABLE', 503)).toBe(true);
    expect(purchaseOutcomeUnknown('CONFLICT', 409)).toBe(true);
    expect(purchaseOutcomeUnknown('SOMETHING_NEW', 500)).toBe(true);
  });
  it('treats a coded refusal as definite', () => {
    expect(purchaseOutcomeUnknown('INSUFFICIENT_FUNDS', 402)).toBe(false);
    expect(purchaseOutcomeUnknown('PRICE_CHANGED', 409)).toBe(false);
    expect(purchaseOutcomeUnknown('QUOTE_EXPIRED', 410)).toBe(false);
    expect(purchaseOutcomeUnknown('IDEMPOTENCY_CONFLICT', 422)).toBe(false);
    expect(purchaseOutcomeUnknown('CONFLICT', 409, { reason: 'ACTIVITY_LOCKED' })).toBe(false);
    expect(purchaseOutcomeUnknown('GUEST_NOT_ALLOWED', 403)).toBe(false);
  });
});
