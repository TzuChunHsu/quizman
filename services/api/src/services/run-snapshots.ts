/**
 * The solo run row as this isolate last wrote it on the hot path (services/solo-hot.ts), keyed by run id. A snapshot is
 * only used when the database reports the same revision: every write that changes an active run's fields goes through
 * saveRun() or the hot write, and both bump the revision (insertPlan's planned_count and settle()'s settlement are
 * written in the same transaction as a saveRun(); lifecycle trims only ended runs). A snapshot is remembered only after
 * its write succeeded, so a revision this isolate holds is one the database committed. Snapshots never carry
 * settled_at or settlement; readers that need them read those columns.
 */
import type { RunRow } from './solo';

const SNAPSHOT_MAX = 5000;
const snapshots = new Map<string, RunRow>();

export function rememberSnapshot(run: RunRow): void {
  snapshots.delete(run.run_id);
  snapshots.set(run.run_id, run);
  while (snapshots.size > SNAPSHOT_MAX) snapshots.delete(snapshots.keys().next().value!);
}

export function snapshotOf(runId: string): RunRow | undefined {
  return snapshots.get(runId);
}

/** Tests only. */
export function clearRunSnapshots(): void {
  snapshots.clear();
}
