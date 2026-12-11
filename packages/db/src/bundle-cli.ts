import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { buildBundle, BUNDLE_PATH } from './bundle';

const text = buildBundle();
if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(BUNDLE_PATH, 'utf8');
  } catch {
    // missing counts as stale
  }
  if (current !== text) {
    console.error('supabase/bundle/apply_migrations.sql is out of date; run `pnpm db:bundle`');
    process.exit(1);
  }
  console.log('bundle up to date');
} else {
  mkdirSync(dirname(BUNDLE_PATH), { recursive: true });
  writeFileSync(BUNDLE_PATH, text);
  console.log(`wrote ${BUNDLE_PATH}`);
}
