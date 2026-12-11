import { beforeAll, describe, expect, it } from 'vitest';
import { generateKeyPairSync, createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publicKeyPem } from '../src/plan';
import { VERIFY_HTML, VERIFY_JS } from '../src/verify';

type Check = { ok: boolean; text: string };
type Result = { ok: boolean; checks: Check[]; chunks?: number; bytes?: number; myKeyId: string };
type Verify = (pem: string, file: Blob, manifest: unknown) => Promise<Result>;
// the page's own source, run in Node (WebCrypto, Blob, atob and btoa are globals in Node 22)
const verifyBackup = new Function(`${VERIFY_JS}; return verifyBackup;`)() as Verify;

const keys = () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 4096 });
  const oneLine = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  return { pub: publicKeyPem(oneLine), priv: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() };
};

let enc: Buffer;
let manifest: Record<string, unknown>;
let k: ReturnType<typeof keys>;
let other: ReturnType<typeof keys>;

beforeAll(async () => {
  const { encryptFile, keyId } = (await import('../container/backup.mjs' as string)) as {
    encryptFile: (i: string, o: string, pem: string) => Promise<void>;
    keyId: (pem: string) => string;
  };
  k = keys();
  other = keys();
  const dir = mkdtempSync(join(tmpdir(), 'qm-verify-'));
  const plain = randomBytes((1 << 20) * 2 + 12345); // three chunks, the last one short
  writeFileSync(join(dir, 'd'), plain);
  await encryptFile(join(dir, 'd'), join(dir, 'e'), k.pub);
  enc = readFileSync(join(dir, 'e'));
  const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  manifest = {
    dump: { bytes: plain.length, sha256: sha(plain) },
    encrypted: { bytes: enc.length, sha256: sha(enc), keyId: keyId(k.pub) },
    restoreTest: { ok: true },
  };
}, 60_000);

describe('backup check page', () => {
  it('decrypts every chunk and matches the manifest', async () => {
    const r = await verifyBackup(k.priv, new Blob([enc]), manifest);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.chunks).toBe(3);
    expect(r.bytes).toBe((manifest.dump as { bytes: number }).bytes);
    expect(r.myKeyId).toBe((manifest.encrypted as { keyId: string }).keyId);
  });

  it('works without a manifest', async () => {
    expect((await verifyBackup(k.priv, new Blob([enc]), null)).ok).toBe(true);
  });

  it('refuses another key pair by its key id', async () => {
    const r = await verifyBackup(other.priv, new Blob([enc]), manifest);
    expect(r.ok).toBe(false);
    expect(r.checks[0]?.text).toContain('金鑰識別碼');
  });

  it('refuses a changed byte and a cut file', async () => {
    const bad = Buffer.from(enc);
    const at = bad.length - 100;
    bad.writeUInt8(bad.readUInt8(at) ^ 1, at);
    await expect(verifyBackup(k.priv, new Blob([bad]), manifest)).rejects.toThrow('驗證失敗');
    // cut exactly at a chunk boundary: the new last chunk was sealed as "not last", so it fails too
    const first = 6 + 4 + enc.readUInt32BE(6);
    const cut = enc.subarray(0, first + 32 + (1 << 20));
    await expect(verifyBackup(k.priv, new Blob([cut]), manifest)).rejects.toThrow('驗證失敗');
    await expect(verifyBackup(k.priv, new Blob([enc.subarray(0, enc.length - 7)]), manifest)).rejects.toThrow();
  });

  it('reports a manifest that does not match', async () => {
    const wrong = { ...manifest, dump: { bytes: 1, sha256: '00' } };
    const r = await verifyBackup(k.priv, new Blob([enc]), wrong);
    expect(r.ok).toBe(false);
    expect(r.checks.some((c) => !c.ok && c.text.includes('解密後大小'))).toBe(true);
  });

  it('page embeds the same checker and has no backslash escapes that the template would eat', () => {
    expect(VERIFY_HTML).toContain('async function verifyBackup');
    expect(VERIFY_JS).not.toContain('\\');
  });
});
