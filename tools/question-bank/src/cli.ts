import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateBank } from './validate';

const file = process.argv[2];
if (!file) {
  console.error('usage: pnpm qb:validate <questions.json>');
  process.exit(2);
}
// pnpm --filter runs in the package dir; resolve relative to where the user invoked it.
const raw = JSON.parse(readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), file), 'utf8')) as unknown[];
const r = validateBank(raw, { now: Date.now(), volatileDays: 30, stableDays: 365 });
for (const i of r.issues) console.log(`${i.level === 'error' ? '✗' : '!'} ${i.key}: ${i.message}`);
console.log(`\n${r.questions.length} parsed, ${r.errors} errors, ${r.issues.length - r.errors} warnings`);
console.log('balance (category/difficulty/mode):', JSON.stringify(r.balance, null, 1));
console.log('prompt types (media mix):', JSON.stringify(r.promptTypes));
process.exit(r.errors ? 1 : 0);
