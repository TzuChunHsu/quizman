/**
 * Idempotency store (plan §09.1, T02B-04): scope = actor + operation + key, bound to a payload hash.
 * - Same key + same payload after commit → original result (even if state since moved on).
 * - Same key + different payload → IDEMPOTENCY_CONFLICT.
 * - Concurrent duplicate while in progress → CONFLICT (client retries with the same key).
 * The business mutation and the stored response commit in ONE transaction.
 */
import { ApiError, canonicalJson, sha256 } from '@ka/shared';
import type { Sql, TxSql } from '@ka/db';

export interface IdemResult<T> {
  status: number;
  body: T;
  replayed: boolean;
}

export async function withIdempotency<T>(
  sql: Sql,
  scope: { actor: string; operation: string; key: string },
  payload: unknown,
  fn: (tx: TxSql) => Promise<{ status?: number; body: T }>,
): Promise<IdemResult<T>> {
  const payloadHash = await sha256(canonicalJson(payload ?? null));
  try {
    return await sql.begin(async (tx) => {
      const inserted = await tx<{ payload_hash: string }[]>`
        INSERT INTO ops.idempotency_keys (actor, operation, key, payload_hash, status)
        VALUES (${scope.actor}, ${scope.operation}, ${scope.key}, ${payloadHash}, 'IN_PROGRESS')
        ON CONFLICT DO NOTHING RETURNING payload_hash`;
      if (inserted.length === 0) {
        const [row] = await tx<
          { payload_hash: string; status: string; http_status: number | null; response: T | null }[]
        >`
          SELECT payload_hash, status, http_status, response FROM ops.idempotency_keys
          WHERE actor = ${scope.actor} AND operation = ${scope.operation} AND key = ${scope.key} FOR UPDATE`;
        if (!row) throw new ApiError('CONFLICT', 'idempotency race; retry');
        if (row.payload_hash !== payloadHash)
          throw new ApiError('IDEMPOTENCY_CONFLICT', 'same Idempotency-Key used with a different payload');
        if (row.status === 'DONE') return { status: row.http_status ?? 200, body: row.response as T, replayed: true };
        throw new ApiError('CONFLICT', 'request with this Idempotency-Key is still in progress');
      }
      const r = await fn(tx);
      const status = r.status ?? 200;
      await tx`
        UPDATE ops.idempotency_keys SET status = 'DONE', http_status = ${status}, response = ${tx.json(r.body as never)}
        WHERE actor = ${scope.actor} AND operation = ${scope.operation} AND key = ${scope.key}`;
      return { status, body: r.body, replayed: false };
    });
  } catch (e) {
    // unique-violation from a concurrent insert of the same key → treat as in-progress conflict
    if ((e as { code?: string }).code === '23505' && String((e as Error).message).includes('idempotency_keys')) {
      throw new ApiError('CONFLICT', 'request with this Idempotency-Key is in progress');
    }
    throw e;
  }
}
