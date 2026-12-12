/**
 * `pnpm --filter @ka/question-bank run drafts [--write-manifest]`
 * Validates every AI draft file in content/question-bank/ai-drafts (see ai-drafts.ts) and prints a per-topic report.
 * With --write-manifest it rewrites manifest.json (hashes and counts) after a bankVersion bump.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildManifest, checkAiDrafts, DraftManifestZ, DraftTopicZ, type DraftFile } from './ai-drafts';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../content/question-bank');
const dir = join(root, 'ai-drafts');
const samples = resolve(fileURLToPath(new URL('.', import.meta.url)), '../samples/sample-questions.json');

const files: DraftFile[] = readdirSync(dir)
  .filter((f) => f.endsWith('.json') && f !== 'manifest.json')
  .sort()
  .map((f) => ({ file: f, text: readFileSync(join(dir, f), 'utf8') }));
const topics = DraftTopicZ.array().parse(JSON.parse(readFileSync(join(root, 'topics.json'), 'utf8')));
const manifestPath = join(dir, 'manifest.json');
const manifest = DraftManifestZ.parse(JSON.parse(readFileSync(manifestPath, 'utf8')));

if (process.argv.includes('--write-manifest')) {
  const next = buildManifest(files, manifest.bankVersion);
  writeFileSync(manifestPath, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`manifest.json written for bankVersion ${next.bankVersion}`);
  process.exit(0);
}

const r = checkAiDrafts(files, topics, manifest, {
  now: Date.now(),
  reference: JSON.parse(readFileSync(samples, 'utf8')) as unknown[],
});
for (const i of r.issues)
  console.log(`${i.level === 'error' ? '✗' : '!'} ${r.fileOf.get(i.key) ?? ''} ${i.key}: ${i.message}`);
console.log(`\n${r.drafts.length} AI_DRAFT questions in ${files.length} files, bankVersion ${manifest.bankVersion}`);
console.log(`${r.errors} errors, ${r.issues.length - r.errors} warnings (every row is UNVERIFIED until reviewed)`);
console.log('\ntopic                  EASY NORMAL HARD total');
for (const [t, c] of Object.entries(r.perTopic))
  console.log(
    `${t.padEnd(22)} ${String(c.EASY).padStart(4)} ${String(c.NORMAL).padStart(6)} ${String(c.HARD).padStart(4)} ${String(c.total).padStart(5)}`,
  );
console.log('\nbalance (category/difficulty/mode):', JSON.stringify(r.balance));
process.exit(r.errors ? 1 : 0);
