import { connect } from './index';
import { migrate } from './migrate';

const url = process.env.MIGRATOR_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error('Set MIGRATOR_DATABASE_URL (short-lived migrator credential; never the runtime API role).');
  process.exit(1);
}
const sql = connect({ url, max: 1 });
try {
  const applied = await migrate(sql);
  console.log(applied.length ? `applied: ${applied.join(', ')}` : 'up to date');
} finally {
  await sql.end();
}
