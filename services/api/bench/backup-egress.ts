/** Local origin-wire measurement for the existing snapshot and pg_dump workflow. */
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
// @ts-expect-error plain ESM module without types (the backup container)
import { dumpDatabase, TARGETS } from '../../backup/container/backup.mjs';
import { startWireProxy } from './wire-proxy';

const origin = new URL(process.env.BENCH_BACKUP_DATABASE_URL ?? '');
const target = process.env.BENCH_BACKUP_TARGET;
if (
  origin.protocol !== 'postgres:' ||
  origin.hostname !== '127.0.0.1' ||
  !origin.port ||
  !/^\/ka_test_[a-z0-9_]+$/.test(origin.pathname) ||
  origin.search ||
  origin.hash ||
  (target !== 'game' && target !== 'cms')
)
  throw new Error('Use a disposable loopback PostgreSQL fixture named ka_test_* and choose game or cms');

const dir = await mkdtemp(join(tmpdir(), 'qm-backup-egress-'));
try {
  const proxy = await startWireProxy({ targetHost: origin.hostname, targetPort: Number(origin.port) });
  try {
    origin.port = String(proxy.port);
    origin.searchParams.set('sslmode', 'disable');
    origin.searchParams.set('gssencmode', 'disable');
    const start = performance.now();
    const dump = await dumpDatabase({
      bin: process.env.PG_BIN ?? '/usr/lib/postgresql/17/bin',
      url: origin.toString(),
      schemas: TARGETS[target].schemas,
      dir,
      name: target,
    });
    const { bytesFromServer, bytesToServer, roundTrips, connections } = proxy.snapshot();
    console.log(
      JSON.stringify({
        target,
        serverVersion: dump.serverVersion,
        tables: dump.tables.length,
        originResponseBytes: bytesFromServer,
        originRequestBytes: bytesToServer,
        databaseRoundTrips: roundTrips,
        connections,
        compressedArchiveBytes: (await stat(dump.file)).size,
        elapsedMs: performance.now() - start,
      }),
    );
  } finally {
    await proxy.close();
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
