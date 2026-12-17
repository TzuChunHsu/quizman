/**
 * Export approved banks offline to an empty private directory. On rotation, pass
 * --prior-manifest <private file> <digest from the currently trusted Worker setting>.
 * This carries all old coordinates forward; keep their existing R2 objects.
 * Only upload newly emitted bank objects. Never overwrite an existing object.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { publishedBanks } from './bundle-banks-cli';

const repository = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const MANIFEST_BYTES = 32 * 1024;
const MAX_APPROVALS = 128;
const MAX_CURRENT = 40;
const SHA256_RE = /^[0-9a-f]{64}$/;
const ApprovalZ = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/),
  version: z.number().int().min(1).max(2_147_483_647),
  sha256: z.string().regex(SHA256_RE),
  current: z.boolean(),
});
type Approval = z.infer<typeof ApprovalZ>;

const [input, destination, priorOption, priorPath, priorDigest] = process.argv.slice(2);
if (
  !input ||
  !destination ||
  !(
    process.argv.length === 4 ||
    (process.argv.length === 7 && priorOption === '--prior-manifest' && priorPath && priorDigest)
  )
)
  throw new Error(
    'usage: export-private-banks <private reviewed JSON directory> <empty private output directory> ' +
      '[--prior-manifest <private manifest file> <previous trusted SHA-256 digest>]',
  );

function privatePath(path: string) {
  const absolute = realpathSync(path);
  const r = relative(repository, absolute);
  if (!(r.startsWith('../') || isAbsolute(r))) throw new Error('private bank paths must be outside the repository');
  return absolute;
}

const coordinate = ({ id, version }: Approval) => `${id}:${version}`;
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

function previousApprovals(path: string, digest: string): Map<string, Approval> {
  if (!SHA256_RE.test(digest)) throw new Error('invalid previous manifest digest');
  const file = privatePath(path);
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > MANIFEST_BYTES)
    throw new Error('previous manifest must be a regular file no larger than 32 KiB');
  const bytes = readFileSync(file);
  if (bytes.byteLength > MANIFEST_BYTES || sha256(bytes) !== digest)
    throw new Error('previous manifest digest mismatch');
  const parsed = z
    .array(ApprovalZ)
    .min(1)
    .max(MAX_APPROVALS)
    .safeParse(JSON.parse(bytes.toString('utf8')));
  if (!parsed.success) throw new Error('invalid previous approval manifest');
  const old = new Map<string, Approval>();
  const current = new Set<string>();
  for (const entry of parsed.data) {
    const key = coordinate(entry);
    if (old.has(key) || (entry.current && current.has(entry.id)))
      throw new Error('duplicate previous approval coordinate or current category');
    if (entry.current) current.add(entry.id);
    old.set(key, entry);
  }
  if (current.size > MAX_CURRENT) throw new Error('too many previous current approvals');
  return old;
}

const source = privatePath(input);
const out = privatePath(destination);
if (readdirSync(out).length) throw new Error('private output directory must be empty');
const old = priorPath && priorDigest ? previousApprovals(priorPath, priorDigest) : new Map<string, Approval>();
const raw = readdirSync(source)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(privatePath(join(source, f)), 'utf8')) as unknown);
const approved = publishedBanks(raw);
if (!approved.length || approved.length !== raw.length || approved.length > MAX_CURRENT)
  throw new Error('provide 1–40 approved, playable banks, with no drafts or invalid input');
if (new Set(approved.map((bank) => bank.id)).size !== approved.length)
  throw new Error('provide one current version per bank');

const entries = new Map([...old.entries()].map(([key, entry]) => [key, { ...entry, current: false }]));
const artifacts = [];
for (const bank of approved) {
  const data = JSON.stringify(bank);
  if (Buffer.byteLength(data) > 128 * 1024) throw new Error('private category bank exceeds 128 KiB');
  const approval = ApprovalZ.parse({ id: bank.id, version: bank.version, sha256: sha256(data), current: true });
  const key = coordinate(approval);
  const prior = old.get(key);
  if (prior && prior.sha256 !== approval.sha256)
    throw new Error(`immutable category-bank coordinate changed: ${key}; bump the version`);
  entries.set(key, approval);
  if (!prior) artifacts.push({ ...approval, data });
}
if (entries.size > MAX_APPROVALS)
  throw new Error('combined manifest exceeds 128 approvals; do not drop history until pinned games and retries expire');
const manifest = JSON.stringify(
  Array.from(entries.values()).sort((a, b) => a.id.localeCompare(b.id) || a.version - b.version),
);
if (Buffer.byteLength(manifest) > MANIFEST_BYTES) throw new Error('combined manifest exceeds 32 KiB');
const digest = sha256(manifest);

// Validate every byte and coordinate before creating any output file.
for (const { id, version, data } of artifacts) {
  const folder = join(out, 'category-banks', `v${version}`);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  writeFileSync(join(folder, `${id}.json`), data, { mode: 0o600, flag: 'wx' });
}
const manifestFolder = join(out, 'category-banks', 'manifests');
mkdirSync(manifestFolder, { recursive: true, mode: 0o700 });
writeFileSync(join(manifestFolder, `${digest}.json`), manifest, { mode: 0o600, flag: 'wx' });
writeFileSync(join(out, 'manifest-sha256.txt'), `${digest}\n`, { mode: 0o600, flag: 'wx' });
console.log(`Exported ${artifacts.length} new object(s) and kept ${old.size} prior approval(s). No upload performed.`);
