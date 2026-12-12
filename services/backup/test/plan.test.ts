import { describe, expect, it } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  alertBody,
  alertText,
  containerEnv,
  dayKey,
  ENTRYPOINT,
  fileKey,
  manifestKey,
  publicKeyPem,
  redact,
  retentionPlan,
  weekOf,
  targetsFor,
} from '../src/plan';
import { BACKUP_SCRIPT_BASE64, BACKUP_SCRIPT_SHA256 } from '../src/script.generated';
import { createHash } from 'node:crypto';

const days = (from: string, n: number) =>
  Array.from({ length: n }, (_, i) => dayKey(Date.parse(`${from}T08:00:00Z`) + i * 86_400_000));

describe('retention', () => {
  it('keeps the newest 14 days and the first backup of each of the last 6 months', () => {
    const all = days('2026-03-01', 300); // 2026-03-01 … 2026-12-25
    const today = all.at(-1)!;
    const removed = new Set(retentionPlan(all, today, 14, 6, true));
    const kept = all.filter((d) => !removed.has(d));
    expect(kept.filter((d) => !d.endsWith('-01'))).toEqual(all.slice(-14).filter((d) => !d.endsWith('-01')));
    expect(kept.filter((d) => d.endsWith('-01') && !all.slice(-14).includes(d))).toEqual([
      '2026-07-01',
      '2026-08-01',
      '2026-09-01',
      '2026-10-01',
      '2026-11-01',
      '2026-12-01',
    ]);
    expect(removed.has('2026-06-01')).toBe(true);
  });

  it('keeps daily, weekly and monthly backups, and deletes the rest', () => {
    const all = days('2026-03-01', 300); // 2026-03-01 … 2026-12-25
    const today = all.at(-1)!;
    const removed = new Set(retentionPlan(all, today, 14, 6, true, 8));
    const kept = all.filter((d) => !removed.has(d));
    expect(weekOf('2026-12-11')).toBe('2026-12-07'); // Friday → Monday
    expect(weekOf('2026-12-07')).toBe('2026-12-07');
    const daily = all.slice(-14);
    const weekly = kept.filter((d) => !daily.includes(d) && !d.endsWith('-01'));
    // the Mondays of the 8 newest weeks, less those still among the daily copies
    expect(weekly).toEqual(['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07']);
    expect(kept.length).toBe(14 + weekly.length + 6);
    // without weekly copies nothing changes from before
    expect(retentionPlan(all, today, 14, 6, true)).toEqual(retentionPlan(all, today, 14, 6, true, 0));
  });

  it('deletes nothing after a failed day, and never more than it has', () => {
    const all = days('2026-01-01', 60);
    expect(retentionPlan(all, all.at(-1)!, 14, 6, false)).toEqual([]);
    expect(retentionPlan(['2026-12-10'], '2026-12-11', 14, 6, true)).toEqual([]);
    expect(retentionPlan(['junk', 'status', '2099-01-01'], '2026-12-11', 1, 0, true)).toEqual([]);
  });

  it('puts each day in its own folder, the manifest beside the file', () => {
    expect(fileKey('2026-12-11', 'game')).toBe('daily/2026-12-11/game.qmbk');
    expect(manifestKey('2026-12-11', 'cms')).toBe('daily/2026-12-11/cms.manifest.json');
  });
});

describe('container setup', () => {
  const { publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 4096,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const oneLine = Buffer.from(publicKey).toString('base64');

  it('turns the one-line public key into PEM and refuses a placeholder, a short key or junk', () => {
    const pem = publicKeyPem(oneLine);
    expect(pem.startsWith('-----BEGIN PUBLIC KEY-----\n')).toBe(true);
    expect(publicKeyPem(pem)).toBe(pem); // a pasted PEM works too
    expect(() => publicKeyPem(undefined)).toThrow();
    expect(() => publicKeyPem('REPLACE_BACKUP_PUBLIC_KEY')).toThrow();
    expect(() => publicKeyPem('abc')).toThrow();
    const small = generateKeyPairSync('rsa', {
      modulusLength: 1024,
      publicKeyEncoding: { type: 'spki', format: 'der' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    expect(() => publicKeyPem(Buffer.from(small.publicKey).toString('base64'))).toThrow();
  });

  it('starts the container with the embedded job, the key and only the configured databases', () => {
    const env = containerEnv({ GAME_DB_URL: 'postgresql://a', BACKUP_PUBLIC_KEY: oneLine }, BACKUP_SCRIPT_BASE64);
    expect(Object.keys(env).sort()).toEqual([
      'BACKUP_PUBLIC_KEY',
      'GAME_DB_URL',
      'KA_BACKUP_SCRIPT',
      'SCRATCH_GID',
      'SCRATCH_UID',
    ]);
    expect(ENTRYPOINT.join(' ')).toContain('postgresql17');
    expect(ENTRYPOINT.join(' ')).toContain('node /tmp/backup.mjs serve');
    expect(targetsFor({ GAME_DB_URL: 'x' })).toEqual({ run: ['game'], missing: ['cms'] });
  });

  it('the embedded job script is the current container/backup.mjs', () => {
    const src = readFileSync(new URL('../container/backup.mjs', import.meta.url));
    expect(Buffer.from(BACKUP_SCRIPT_BASE64, 'base64').equals(src)).toBe(true);
    expect(createHash('sha256').update(src).digest('hex')).toBe(BACKUP_SCRIPT_SHA256);
  });
});

describe('alerts', () => {
  it('says nothing when every database is backed up', () => {
    expect(alertText('2026-12-11', [{ target: 'game', ok: true, stage: 'verify' }])).toBeNull();
  });

  it('names each failed database and step in Traditional Chinese, without connection strings', () => {
    const text = alertText('2026-12-11', [
      {
        target: 'game',
        ok: false,
        stage: 'backup',
        error: 'pg_dump failed: postgresql://postgres.abc:hunter2@pooler:5432/postgres',
      },
      { target: 'cms', ok: true, stage: 'verify' },
    ])!;
    expect(text).toContain('QuizMan 每日備份 2026-12-11 有 1 項失敗');
    expect(text).toContain('遊戲資料庫：匯出失敗');
    expect(text).not.toContain('hunter2');
    expect(JSON.parse(alertBody(text))).toEqual({ content: text, text });
    expect(redact('password=secret1 ok')).toBe('password=… ok');
  });
});
