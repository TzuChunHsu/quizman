/**
 * `pnpm qb:import-csv <in.csv> [out.json]` — convert a CSV sheet to authoring JSON and run the full validator.
 * Writes the JSON only when there are no errors. Output rows are DRAFTS for CMS review; nothing is approved here.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { csvToAuthoring } from './csv';
import { validateBank } from './validate';

const [input, output] = process.argv.slice(2);
if (!input) {
  console.error('usage: pnpm qb:import-csv <questions.csv> [out.json]');
  process.exit(2);
}
const cwd = process.env.INIT_CWD ?? process.cwd();
const conv = csvToAuthoring(readFileSync(resolve(cwd, input), 'utf8'));
for (const e of conv.errors) console.log(`✗ line ${e.line}: ${e.message}`);
const r = validateBank(conv.records, { now: Date.now(), volatileDays: 30, stableDays: 365 });
for (const i of r.issues) console.log(`${i.level === 'error' ? '✗' : '!'} ${i.key}: ${i.message}`);
const errors = conv.errors.length + r.errors;
const unverified = r.questions.filter((q) => !q.verifiedAt || !q.reviewer).length;
console.log(
  `\n${conv.records.length} rows, ${r.questions.length} parsed, ${errors} errors, ${r.issues.length - r.errors} warnings, ${unverified} unverified`,
);
if (errors) process.exit(1);
if (output) {
  writeFileSync(resolve(cwd, output), JSON.stringify(r.questions, null, 2) + '\n', 'utf8');
  console.log(`wrote ${r.questions.length} DRAFT questions → ${output} (review + approval happen in the CMS)`);
}
