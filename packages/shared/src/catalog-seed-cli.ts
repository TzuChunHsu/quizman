/**
 * Writes the operations-ready launch catalog into the CMS seed file (docs/ECONOMY_CATALOG.md).
 *   pnpm catalog:seed           rewrite infra/directus/schema/seed-items.json
 *   pnpm catalog:seed --check   exit 1 when the file is out of date (CI and the unit test use the same builder)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ACHIEVEMENTS } from './achievements';
import { buildCatalogSeed, type SeedFile } from './catalog-seed';

const file = fileURLToPath(new URL('../../../infra/directus/schema/seed-items.json', import.meta.url));
const current = JSON.parse(readFileSync(file, 'utf8')) as SeedFile;
const built = buildCatalogSeed(current, ACHIEVEMENTS);
if (process.argv.includes('--check')) {
  // structural comparison: the committed file is prettier-formatted
  if (JSON.stringify(current) !== JSON.stringify(built)) {
    console.error('seed-items.json is out of date: run pnpm catalog:seed');
    process.exit(1);
  }
  console.log('seed-items.json is up to date');
} else {
  writeFileSync(file, `${JSON.stringify(built, null, 2)}\n`);
  console.log(`wrote ${file} (run pnpm format to apply prettier)`);
}
