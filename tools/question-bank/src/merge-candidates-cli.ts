/**
 * `pnpm --filter @ka/question-bank run merge-candidates <current bank JSON> <reviewed-candidates JSON>
 *   <empty private output directory> --reviewer <name>`
 *
 * Writes `<id>.json` (the next version) and `merge-report.json` into the output directory, both outside the repository.
 * Nothing is uploaded. Next: run export-private-banks with the complete current set (see docs/PRIVATE_CATEGORY_BANKS.md).
 */
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CapacityPolicyZ } from './category-bank';
import { mergeApprovedCandidates } from './merge-candidates';

const repository = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const args = process.argv.slice(2);
const flag = args.indexOf('--reviewer');
const reviewer = flag >= 0 ? args[flag + 1] : undefined;
const [bankPath, handoffPath, outDir] = flag >= 0 ? args.filter((_, i) => i !== flag && i !== flag + 1) : args;
if (!bankPath || !handoffPath || !outDir || !reviewer)
  throw new Error(
    'usage: merge-candidates <current bank JSON> <reviewed-candidates JSON> <empty private output directory> --reviewer <name>',
  );

function privatePath(path: string) {
  const absolute = realpathSync(path);
  const r = relative(repository, absolute);
  if (!(r.startsWith('../') || isAbsolute(r))) throw new Error('private bank paths must be outside the repository');
  return absolute;
}

const policy = CapacityPolicyZ.parse(
  JSON.parse(readFileSync(join(repository, 'content/category-bank/capacity-policy.json'), 'utf8')),
);
const out = privatePath(outDir);
if (readdirSync(out).length) throw new Error('private output directory must be empty');
const result = mergeApprovedCandidates(
  JSON.parse(readFileSync(privatePath(bankPath), 'utf8')),
  JSON.parse(readFileSync(privatePath(handoffPath), 'utf8')),
  { reviewer, reviewedAt: new Date().toISOString(), policy },
);
for (const o of result.outcomes)
  console.log(
    `${o.result.padEnd(7)} ${o.displayAnswer}${o.answerId ? ` → ${o.answerId}` : ''}${o.reason ? ` (${o.reason})` : ''}`,
  );
writeFileSync(join(out, 'merge-report.json'), JSON.stringify(result.outcomes, null, 2), { mode: 0o600, flag: 'wx' });
if (!result.bank) {
  console.log('Nothing to apply; no new version written.');
} else {
  writeFileSync(join(out, `${result.bank.id}.json`), JSON.stringify(result.bank, null, 2) + '\n', {
    mode: 0o600,
    flag: 'wx',
  });
  console.log(`Wrote ${result.bank.id} version ${result.bank.version}. No upload performed.`);
}
