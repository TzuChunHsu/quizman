// Types for the parts of cosmetic-assets.js that the API's database test imports (services/api/test).
type Row = Record<string, unknown> & { id?: string };
export const JOB: { leaseMs: number; heartbeatMs: number; backoffMs: number[]; maxAttempts: number };
export function sqlJobStore(query: (sql: string, params: unknown[]) => Promise<Row[]>): {
  candidates(now: number, limit?: number): Promise<Row[]>;
  claim(id: string, jobId: string, owner: string, now: number): Promise<Row | null>;
  heartbeat(id: string, jobId: string, owner: string, now: number): Promise<number>;
  finish(
    id: string,
    jobId: string,
    owner: string,
    result: { files: unknown; sizeReport: unknown; preview: string | null; note: string },
  ): Promise<number>;
  retry(id: string, jobId: string, owner: string, at: number, error: string): Promise<number>;
  fail(id: string, jobId: string, owner: string, error: string): Promise<number>;
};
