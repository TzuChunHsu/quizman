import { connect } from './index';
import { verifyDatabase } from './verify';

const url = process.env.MIGRATOR_DATABASE_URL;
if (!url) {
  console.error('Set MIGRATOR_DATABASE_URL (the project owner / migrator connection; never the runtime API role).');
  process.exit(1);
}
const sql = connect({ url, max: 1 });
try {
  const rows = await verifyDatabase(sql);
  for (const r of rows) console.log(`${r.passed ? 'PASS' : 'FAIL'}  ${r.check_id}  ${r.detail}`);
  const failed = rows.filter((r) => !r.passed);
  console.log(failed.length ? `${failed.length} check(s) failed` : `all ${rows.length} checks passed`);
  process.exitCode = failed.length ? 1 : 0;
} finally {
  await sql.end();
}
