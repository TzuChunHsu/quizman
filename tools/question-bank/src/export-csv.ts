/**
 * `pnpm qb:export-csv <in.json> [out.csv]` — write authoring JSON (e.g. a drafts file or the samples) as a CSV sheet
 * in the importer's column order. Cells that a spreadsheet would run as a formula get a leading `'` (CSV injection
 * guard), which `qb:import-csv` strips again. Without `out.csv` the CSV goes to stdout.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { authoringToCsv } from './csv';
import { AuthoringQuestionZ } from './validate';

const [input, output] = process.argv.slice(2);
if (!input) {
  console.error('usage: pnpm qb:export-csv <questions.json> [out.csv]');
  process.exit(2);
}
const cwd = process.env.INIT_CWD ?? process.cwd();
const raw: unknown = JSON.parse(readFileSync(resolve(cwd, input), 'utf8'));
if (!Array.isArray(raw)) {
  console.error('expected a JSON array of authoring questions');
  process.exit(1);
}
const parsed = raw.map((r, i) => ({ i, p: AuthoringQuestionZ.safeParse(r) }));
const bad = parsed.filter((x) => !x.p.success);
for (const { i, p } of bad)
  console.error(`✗ #${i}: ${p.error!.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ')}`);
const out = authoringToCsv(parsed.flatMap((x) => (x.p.success ? [x.p.data] : [])));
for (const e of out.errors) console.error(`✗ ${e.key}: ${e.message}`);
if (bad.length || out.errors.length) {
  console.error('nothing written');
  process.exit(1);
}
if (output) {
  writeFileSync(resolve(cwd, output), out.csv, 'utf8');
  console.error(`wrote ${raw.length} rows → ${output}`);
} else process.stdout.write(out.csv);
