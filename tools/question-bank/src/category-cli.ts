/**
 * Validate Category Survival answer banks.
 *
 *   pnpm cs:validate [dir]   (default: content/category-bank/categories)
 *
 * Prints every error and warning per file and exits 1 if any file has an error. Also checks that the file name
 * matches `categoryId` and that no two files share a category id.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { validateCategoryBank } from '@ka/game-engine';

const root = resolve(
  process.env.INIT_CWD ?? process.cwd(),
  process.argv[2] ?? join(import.meta.dirname, '../../../content/category-bank/categories'),
);
const files = readdirSync(root)
  .filter((f) => f.endsWith('.json'))
  .sort();
let failed = 0;
let answers = 0;
const seen = new Map<string, string>();
const byStatus: Record<string, number> = {};
for (const f of files) {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(join(root, f), 'utf8'));
  } catch (e) {
    console.log(`✗ ${f}: not valid JSON (${(e as Error).message})`);
    failed++;
    continue;
  }
  const issues = validateCategoryBank(data);
  const b = data as { categoryId?: string; status?: string; answers?: unknown[] };
  if (b.categoryId && basename(f, '.json') !== b.categoryId)
    issues.push({ level: 'error', code: 'FILE_NAME', message: `file name should be ${b.categoryId}.json` });
  if (b.categoryId && seen.has(b.categoryId))
    issues.push({
      level: 'error',
      code: 'DUPLICATE_CATEGORY',
      message: `categoryId also used by ${seen.get(b.categoryId)}`,
    });
  if (b.categoryId) seen.set(b.categoryId, f);
  byStatus[String(b.status)] = (byStatus[String(b.status)] ?? 0) + 1;
  answers += Array.isArray(b.answers) ? b.answers.length : 0;
  const errs = issues.filter((i) => i.level === 'error');
  if (errs.length) failed++;
  console.log(`${errs.length ? '✗' : '✓'} ${f} (${Array.isArray(b.answers) ? b.answers.length : 0} answers)`);
  for (const i of issues) console.log(`    ${i.level === 'error' ? 'error' : 'warn '} ${i.code}: ${i.message}`);
}
console.log(
  `\n${files.length} categories, ${answers} answers, status ${JSON.stringify(byStatus)}, ${failed} with errors`,
);
process.exit(failed ? 1 : 0);
