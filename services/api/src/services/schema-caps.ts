import type { AnySql } from '@ka/db';
/**
 * The old ticket table ops.support_requests (support moved to e-mail, P0-06) is still there. A prepared migration
 * (supabase/prepared/0036_retire_rating_history_and_support_requests.sql) drops it once the Owner has handled the open
 * tickets; until then the cleanup rules keep honouring open tickets. Once gone it stays gone for this isolate.
 */
let supportRequestsGone = false;
export async function supportRequestsPresent(sql: AnySql): Promise<boolean> {
  if (supportRequestsGone) return false;
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('ops.support_requests') IS NOT NULL AS ok`;
  supportRequestsGone = !row?.ok;
  return !supportRequestsGone;
}
/** The last answer of supportRequestsPresent, for SQL builders that cannot wait; true until a check saw it gone. */
export function supportRequestsKnownPresent(): boolean {
  return !supportRequestsGone;
}

/** Tests that drop and recreate the schema reset the cached answer. */
export function resetSchemaCapsCache(): void {
  supportRequestsGone = false;
}
