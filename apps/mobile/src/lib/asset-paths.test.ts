import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : /\.tsx?$/.test(name) ? [path] : [];
  });

describe('bundled asset paths', () => {
  it('every picture, sound and data file that a source file names exists', () => {
    // one missing file stops the whole bundle, and neither tsc nor the other tests load the components
    const missing = [...walk(join(root, 'src')), ...walk(join(root, 'app'))].flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/['"](\.{1,2}\/[^'"]+\.(?:webp|png|jpg|mp3|m4a|wav|json|ttf))['"]/g)]
        .filter((m) => !existsSync(join(dirname(file), m[1]!)))
        .map((m) => `${relative(root, file)}: ${m[1]}`),
    );
    expect(missing).toEqual([]);
  });
});
