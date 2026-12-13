import type { AnySql } from '@ka/db';

/** Resolve the one-hop immutable membership owner without adding a query or depending on a new schema column. */
export function membershipRelease(sql: AnySql, releaseId: string) {
  return sql`coalesce((
    SELECT summary->>'bankMembershipReleaseId' FROM content.releases WHERE release_id = ${releaseId}
  ), ${releaseId})`;
}
