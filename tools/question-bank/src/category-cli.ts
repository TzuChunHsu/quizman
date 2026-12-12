/**
 * `pnpm --filter @ka/question-bank run categories [--bundle <out.json>]`
 * Validates every category in content/category-bank/categories (category-bank.ts) and prints a capacity report.
 * --bundle writes the import bundle (categories, capacity, content hashes) for the CMS or DB loader.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBundle, CapacityPolicyZ, validateCategoryBank, type Category } from './category-bank';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../content/category-bank');
const dir = join(root, 'categories');
const policy = CapacityPolicyZ.parse(JSON.parse(readFileSync(join(root, 'capacity-policy.json'), 'utf8')));
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .sort();
const raw = files.map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as unknown);
files.forEach((f, i) => {
  const id = (raw[i] as { id?: string }).id;
  if (`${id}.json` !== f) console.log(`✗ ${f}: file name must be <id>.json (id is ${id})`);
});
const r = validateCategoryBank(raw, policy);
for (const i of r.issues) console.log(`${i.level === 'error' ? '✗' : '!'} ${i.category}: ${i.message}`);

// art ids must name assets in art/manifest.json (null = not drawn yet; the app falls back to cs-cover-default)
const manifest = JSON.parse(readFileSync(join(root, '../../art/manifest.json'), 'utf8')) as {
  items: { id: string; type: string }[];
};
const artTypes = new Map(manifest.items.map((i) => [i.id, i.type]));
let missingArt = 0;
for (const x of r.results) {
  if (!x.category) continue;
  for (const [field, type] of [
    ['coverAssetId', 'survival_category_cover'],
    ['iconAssetId', 'survival_category_icon'],
  ] as const) {
    const id = x.category[field];
    if (id === null) console.log(`! ${x.category.id}: ${field} not set yet`);
    else if (artTypes.get(id) !== type) {
      console.log(`✗ ${x.category.id}: ${field} "${id}" is not a ${type} in art/manifest.json`);
      missingArt++;
    }
  }
}

let answers = 0;
const counts: Record<string, number> = {};
console.log('\ncategory                 zh-TW        diff   answers required capacity          max players');
for (const x of r.results) {
  if (!x.category || !x.capacity) continue;
  answers += x.capacity.answers;
  counts[x.capacity.status] = (counts[x.capacity.status] ?? 0) + 1;
  console.log(
    `${x.category.id.padEnd(24)} ${x.category.nameZhTW.padEnd(8, '　')} ${x.category.difficulty.padEnd(6)} ${String(x.capacity.answers).padStart(7)} ${String(x.capacity.required).padStart(8)} ${x.capacity.status.padEnd(17)} ${x.capacity.maxSupportedPlayers}`,
  );
}
const misnamed = files.filter((f, i) => `${(raw[i] as { id?: string }).id}.json` !== f).length;
console.log(`\n${r.results.length} categories, ${answers} accepted answers, ${JSON.stringify(counts)}`);
console.log(`${r.errors + misnamed + missingArt} errors, ${r.issues.length - r.errors} warnings`);

const at = process.argv.indexOf('--bundle');
if (at > 0) {
  const out = process.argv[at + 1];
  if (!out) {
    console.error('usage: categories --bundle <out.json>');
    process.exit(2);
  }
  const cats = r.results.map((x) => x.category).filter((c): c is Category => !!c);
  const bundle = buildBundle(cats, policy, new Date().toISOString());
  writeFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), out), `${JSON.stringify(bundle, null, 2)}\n`);
  console.log(`bundle written: ${out} (bankHash ${bundle.bankHash.slice(0, 12)})`);
}
process.exit(r.errors + misnamed + missingArt ? 1 : 0);
