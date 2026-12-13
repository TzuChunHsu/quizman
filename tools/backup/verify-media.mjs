#!/usr/bin/env node
/** Verify a private file copy against the media references in an isolated restored database. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';

const DERIVATIVES = {
  game: 'SELECT object_key AS key, sha256, bytes FROM content.media_versions',
  cms: "SELECT object_key AS key, sha256, bytes FROM public.ka_media WHERE nullif(object_key, '') IS NOT NULL",
};
const CMS_FILES = `SELECT filename_disk AS key, filesize AS bytes
  FROM public.directus_files WHERE filename_disk IS NOT NULL`;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/;

export async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function* references(url, sql, bin) {
  const psql = bin ? join(bin, 'psql') : 'psql';
  const command = `SELECT row_to_json(media) FROM (${sql}) AS media`;
  const child = spawn(psql, ['-XAtw', '-v', 'ON_ERROR_STOP=1', '-d', url, '-c', command], {
    env: {
      ...process.env,
      PGOPTIONS: `${process.env.PGOPTIONS ?? ''} -c default_transaction_read_only=on -c statement_timeout=120000`,
    },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const exit = new Promise((resolve) => {
    child.once('error', () => resolve(null));
    child.once('close', resolve);
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  try {
    for await (const line of lines) yield JSON.parse(line);
    if ((await exit) !== 0) throw new Error('Could not read the media inventory from the restored database');
  } finally {
    lines.close();
    if (child.exitCode === null) child.kill();
  }
}

async function verifyFiles(url, sql, dir, bin, needsHash) {
  if (!(await stat(dir)).isDirectory()) throw new Error('The media copy must be a directory');
  const result = { checked: 0, verified: 0, sizeOnly: 0, missing: 0, mismatched: 0, invalid: 0, examples: [] };
  for await (const { key, bytes, sha256 } of references(url, sql, bin)) {
    result.checked++;
    let failure;
    if (
      typeof key !== 'string' ||
      !FILE_NAME.test(key) ||
      !Number.isSafeInteger(bytes) ||
      bytes < 0 ||
      (needsHash && (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(sha256)))
    ) {
      failure = 'invalid';
    } else {
      const file = join(dir, key);
      const info = await lstat(file).catch((error) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (!info) failure = 'missing';
      else if (!info.isFile()) failure = 'invalid';
      else if (bytes !== info.size || (needsHash && (await sha256File(file)) !== sha256.toLowerCase()))
        failure = 'mismatched';
    }
    if (failure) {
      result[failure]++;
      if (result.examples.length < 20)
        result.examples.push({ key: failure === 'invalid' ? null : key, reason: failure });
    } else if (needsHash) result.verified++;
    else result.sizeOnly++;
  }
  return result;
}

export async function verifyRestoredMedia({ target, url, derivatives, cmsFiles, bin = process.env.PG_BIN ?? '' }) {
  if (!Object.hasOwn(DERIVATIVES, target) || !url || !derivatives || (target === 'cms' && !cmsFiles)) {
    throw new Error('A restore target, DB connection and local copies of its media files are required');
  }
  const reports = { derivatives: await verifyFiles(url, DERIVATIVES[target], derivatives, bin, true) };
  if (target === 'cms') reports.cmsFiles = await verifyFiles(url, CMS_FILES, cmsFiles, bin, false);
  return { ok: Object.values(reports).every((r) => r.checked === r.verified + r.sizeOnly), ...reports };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  try {
    const report = await verifyRestoredMedia({
      url: process.env.RESTORE_DATABASE_URL,
      target: arg('--target'),
      derivatives: arg('--derivatives'),
      cmsFiles: arg('--cms-files'),
    });
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
