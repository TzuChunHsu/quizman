import { REALTIME_DELETION_PATH, verifySignedRequest } from '@ka/shared';
import { describe, expect, it, vi } from 'vitest';
import { signedRealtimeClient } from '../src/env';

const userId = '00000000-0000-4000-8000-000000000001';
const lockId = '00000000-0000-4000-8000-000000000002';
const roomId = '00000000-0000-4000-8000-000000000003';
const secret = 'local-fixture-only';

describe('signed account deletion transport', () => {
  it('signs the exact minimal notice and uses a request timeout', async () => {
    const now = 100_000;
    const notice = { userId, lockId, kind: 'ROOM' as const, ref: roomId };
    const send = vi.fn(async (path: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      expect(path).toBe(REALTIME_DELETION_PATH);
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(
        await verifySignedRequest(
          secret,
          'POST',
          path,
          String(init.body),
          Number(headers.get('X-KA-Timestamp')),
          headers.get('X-KA-Signature') ?? '',
          now,
        ),
      ).toBe(true);
      expect(JSON.parse(String(init.body))).toEqual(notice);
      return Response.json({ ...notice, status: 'REVOKED' });
    });
    const client = signedRealtimeClient(send, secret, () => now);
    await expect(client.revokeAccount!(notice)).resolves.toEqual({ ...notice, status: 'REVOKED' });
    expect(send).toHaveBeenCalledOnce();
  });

  it("never treats an older receiver's 404 as acknowledged or sends an ill-typed target", async () => {
    const send = vi.fn(async () => new Response(null, { status: 404 }));
    const client = signedRealtimeClient(send, secret, Date.now);
    await expect(client.revokeAccount!({ userId, lockId, kind: 'QUEUE', ref: roomId })).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    await expect(client.revokeAccount!({ userId, lockId, kind: 'QUEUE', ref: 'TEXT_ENTRY' })).rejects.toThrow('404');
    expect(send).toHaveBeenCalledOnce();
  });
});
