/** Export approved banks to an existing private directory. No uploads or repository edits. */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publishedBanks } from './bundle-banks-cli';

const repository = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const [input, destination] = process.argv.slice(2);
if (!input || !destination || process.argv.length !== 4)
  throw new Error('usage: export-private-banks <private reviewed JSON directory> <empty private output directory>');

function privateDirectory(path: string) {
  const absolute = realpathSync(path);
  const r = relative(repository, absolute);
  if (!(r.startsWith('../') || isAbsolute(r)))
    throw new Error('private bank directories must be outside the repository');
  return absolute;
}
const source = privateDirectory(input);
const out = privateDirectory(destination);
if (readdirSync(out).length) throw new Error('private output directory must be empty');
const raw = readdirSync(source)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(source, f), 'utf8')) as unknown);
const approved = publishedBanks(raw);
if (!approved.length || approved.length !== raw.length || approved.length > 40)
  throw new Error('provide 1–40 approved, playable banks, with no drafts or invalid input');
if (new Set(approved.map((bank) => bank.id)).size !== approved.length)
  throw new Error('provide one current version per bank');
const artifacts = approved.map((bank) => {
  const data = JSON.stringify(bank);
  if (Buffer.byteLength(data) > 128 * 1024) throw new Error('private category bank exceeds 128 KiB');
  return {
    id: bank.id,
    version: bank.version,
    data,
    sha256: createHash('sha256').update(data).digest('hex'),
    current: true,
  };
});
for (const { id, version, data } of artifacts) {
  const folder = join(out, 'category-banks', `v${version}`);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  writeFileSync(join(folder, `${id}.json`), data, { mode: 0o600, flag: 'wx' });
}
const manifest = JSON.stringify(artifacts.map(({ data: _data, ...entry }) => entry));
const digest = createHash('sha256').update(manifest).digest('hex');
const manifestFolder = join(out, 'category-banks', 'manifests');
mkdirSync(manifestFolder, { recursive: true, mode: 0o700 });
writeFileSync(join(manifestFolder, `${digest}.json`), manifest, { mode: 0o600, flag: 'wx' });
writeFileSync(join(out, 'manifest-sha256.txt'), `${digest}\n`, { mode: 0o600, flag: 'wx' });
console.log(`Exported ${artifacts.length} reviewed category bank(s) to private staging. No upload performed.`);
