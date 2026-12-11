/**
 * Static check that every Worker's import graph stays inside what the Workers runtime can run at start-up.
 * Follows relative imports and workspace packages (@ka/<name>[/<sub>]) from each Worker's `main`, and reports any
 * reachable file that imports Node.js file-system or process APIs, uses import.meta.dirname/filename, or pulls in
 * the Node.js-only database tooling ('@ka/db/tooling'). The quizman-api build of 2026-12-11 failed on exactly this:
 * '@ka/db' re-exported the migration tools, whose module-level path resolve() crashed inside workerd.
 * The runtime smoke test (runtime-smoke.mjs) is the real check; this one is fast and runs with the unit tests.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '../..');
export const WORKERS = ['services/api', 'services/realtime', 'apps/invite-web', 'services/cms', 'services/backup'];

const FORBIDDEN = [
  [
    /from ['"](node:)?(fs|fs\/promises|path|child_process|os|module|worker_threads|readline)['"]/,
    'Node.js-only module',
  ],
  [/import\.meta\.(dirname|filename)/, 'import.meta.dirname/filename (undefined in Workers)'],
  [/\bprocess\.(argv|cwd|exit)\b/, 'process.argv/cwd/exit'],
  [/from ['"]@ka\/db\/tooling['"]/, 'Node.js-only database tooling'],
];

function pkgEntry(spec) {
  const m = /^@ka\/([^/]+)(?:\/(.+))?$/.exec(spec);
  if (!m) return null;
  for (const base of ['packages', 'tools', 'services', 'apps']) {
    const pj = join(ROOT, base, m[1], 'package.json');
    if (!existsSync(pj)) continue;
    const exp = JSON.parse(readFileSync(pj, 'utf8')).exports ?? {};
    const target = exp[m[2] ? `./${m[2]}` : '.'];
    if (typeof target === 'string') return join(ROOT, base, m[1], target);
  }
  return null;
}

function resolveFile(from, spec) {
  if (!spec.startsWith('.')) return pkgEntry(spec);
  const base = resolve(dirname(from), spec);
  for (const c of [base, `${base}.ts`, `${base}.js`, `${base}.mjs`, join(base, 'index.ts')])
    if (existsSync(c) && !c.endsWith('/') && /\.(ts|js|mjs)$/.test(c)) return c;
  return null;
}

/** Problems for one Worker: [{ file, reason, via }] (file paths relative to the repository). */
export function boundaryProblems(worker) {
  const toml = readFileSync(join(ROOT, worker, 'wrangler.toml'), 'utf8');
  const main = /^main\s*=\s*"([^"]+)"/m.exec(toml)?.[1];
  if (!main) return [{ file: `${worker}/wrangler.toml`, reason: 'no main', via: '' }];
  return scanFrom(join(ROOT, worker, main));
}

/** Problems in everything reachable from one file. Generated files (*.generated.ts) hold embedded data, not code. */
export function scanFrom(entry) {
  const seen = new Map([[entry, '']]);
  const queue = [entry];
  const problems = [];
  while (queue.length) {
    const file = queue.shift();
    // type-only imports are erased by the bundler
    const src = readFileSync(file, 'utf8')
      .replace(/^import type .*$/gm, '')
      .replace(/^export type .*$/gm, '');
    for (const [re, reason] of FORBIDDEN)
      if (!file.endsWith('.generated.ts') && re.test(src))
        problems.push({ file: relative(ROOT, file), reason, via: seen.get(file) });
    for (const m of src.matchAll(
      /(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g,
    )) {
      const next = resolveFile(file, m[1] ?? m[2]);
      if (next && !seen.has(next)) {
        seen.set(next, relative(ROOT, file));
        queue.push(next);
      }
    }
  }
  return problems;
}
