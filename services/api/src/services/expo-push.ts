/** The Expo push service (ADR 0049): free, one HTTPS API for Apple and Google. Only the scheduled tick and test sends use it. */
export interface PushMessage {
  to: string;
  title: string;
  body: string;
  /** seconds the phone's service keeps trying */
  ttl: number;
  data: Record<string, string>;
}
export type PushTicket = { id: string } | { error: string };
export interface PushSender {
  /** One ticket per message, in order. Throws PushRefused when the service took none of them. */
  send(messages: readonly PushMessage[]): Promise<PushTicket[]>;
  /** What became of earlier tickets: null delivered, a string the reason it was not; a missing id is not known yet. */
  receipts(ids: readonly string[]): Promise<Map<string, string | null>>;
}
/** The service answered and accepted nothing, so the same messages may be tried again. */
export class PushRefused extends Error {}

export const PUSH_BATCH = 100;
export const RECEIPT_BATCH = 300;
const BASE = 'https://exp.host/--/api/v2/push/';
const TIMEOUT_MS = 8000;

interface Row {
  status?: string;
  id?: string;
  details?: { error?: string };
}
const reason = (r: Row | undefined) => String(r?.details?.error ?? 'UNKNOWN').slice(0, 60);

/** `accessToken` is needed only when "Enhanced Security for Push Notifications" is on for the project at expo.dev. */
export function createExpoPush(accessToken?: string, send: typeof fetch = fetch): PushSender {
  const post = async (path: string, body: unknown): Promise<unknown> => {
    const res = await send(BASE + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => null)) as { data?: unknown; errors?: { code?: string }[] } | null;
    // never log the body: it holds device tokens
    if (!res.ok || !json?.data) throw new PushRefused(`${res.status}:${json?.errors?.[0]?.code ?? 'no data'}`);
    return json.data;
  };
  return {
    async send(messages) {
      const rows = (await post(
        'send',
        messages.map((m) => ({ ...m, sound: 'default', channelId: 'default', priority: 'high' })),
      )) as Row[];
      return messages.map((_, i) => {
        const r = rows[i];
        return r?.status === 'ok' && r.id ? { id: r.id } : { error: reason(r) };
      });
    },
    async receipts(ids) {
      const rows = (await post('getReceipts', { ids })) as Record<string, Row>;
      return new Map(Object.entries(rows).map(([id, r]) => [id, r.status === 'ok' ? null : reason(r)]));
    },
  };
}
