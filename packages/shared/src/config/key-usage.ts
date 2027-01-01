/**
 * Static key-level usage scan for config coverage.
 *
 * For each leaf config key we look for a read of its property name (`.name` or `['name']`) in consumer source files
 * (everything under the given roots except tests, the config definition itself and generated files). Dynamic record
 * keys (enum values such as CLASSIC, EASY, MULTIPLE_CHOICE, play_credit) are resolved to their parent property,
 * because code reads them as `x[mode]`.
 *
 * This is a *static reference* check: it proves that some code reads the property, not that the behaviour is
 * correct for every value. Behaviour is covered by the tests listed in the registry and by config-effect tests.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const DYNAMIC = new Set([
  // copy.feedback.<category>: read as deck.feedback[category] (apps/mobile/src/lib/feedback-copy.logic.ts)
  'correct',
  'wrong',
  'streak',
  'fever',
  'clear',
  'win',
  'lose',
  'draw',
  'achievement',
  'CLASSIC',
  'TOPIC',
  'ROOM',
  'RANKED',
  'DAILY',
  'TUTORIAL',
  'MULTIPLE_CHOICE',
  'TEXT_ENTRY',
  'EASY',
  'NORMAL',
  'HARD',
  'TEXT',
  'IMAGE',
  'IMAGE_TEXT',
  'play_credit',
  'coins',
  'gems',
  'life',
  'geography',
  'science',
  'history_culture',
  'entertainment',
  'sports',
  'technology',
  'volatile',
  'stable',
]);

const EXCLUDE_FILE =
  /(\.test\.|\.spec\.|[\\/]test[\\/]|config[\\/](schema|registry|resolve|coverage-cli|key-usage|known-gaps|editor|field-help|field-labels)\.ts$|[\\/]sim[\\/])/;

function walk(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  // sorted so the generated matrix is identical on Windows, macOS and Linux (readdir order differs by filesystem)
  for (const name of readdirSync(dir).sort()) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(name) && !EXCLUDE_FILE.test(p)) out.push(p);
  }
}

/** The property name code must read for this key (skipping dynamic enum segments). */
export function propertyFor(key: string): string {
  const parts = key.split('.');
  for (let i = parts.length - 1; i >= 0; i--) if (!DYNAMIC.has(parts[i]!)) return parts[i]!;
  return parts[0]!;
}

export interface KeyUsage {
  key: string;
  property: string;
  files: string[];
}

export function scanKeyUsage(root: string, roots: string[], keys: string[]): KeyUsage[] {
  const files: string[] = [];
  for (const r of roots) walk(join(root, r), files);
  const sources = files.map((f) => ({ f: relative(root, f).replace(/\\/g, '/'), text: readFileSync(f, 'utf8') }));
  return keys.map((key) => {
    const property = propertyFor(key);
    const re = new RegExp(`(\\.${property}\\b|\\[['"]${property}['"]\\])`);
    return { key, property, files: sources.filter((s) => re.test(s.text)).map((s) => s.f) };
  });
}
