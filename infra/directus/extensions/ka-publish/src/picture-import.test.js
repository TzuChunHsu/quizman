import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  directusSharp,
  driveId,
  driveUrl,
  fetchPicture,
  inParallel,
  pictureRows,
  pictureStandIns,
  shrinkPicture,
} from './picture-import.js';

const ID = '1BvHXx1ua13c8y8NFT8LlQgG4X5ZNWn2M';
const FILE = `drive/${ID}.webp`;
const webp = Buffer.from('RIFF0000WEBPxxxx', 'latin1');
const reply = (status, body = webp, type = 'image/webp') =>
  new Response(body, { status, headers: { 'content-type': type } });
const wait = async () => undefined;

test('only a plain Drive id is accepted, and the host never comes from the sheet', () => {
  assert.equal(driveId(FILE), ID);
  for (const bad of ['a.webp', `drive/${ID}`, `drive/../${ID}.webp`, `drive/${ID}&x=1.webp`, `https://x/${FILE}`, null])
    assert.equal(driveId(bad), null);
  assert.equal(new URL(driveUrl(ID)).hostname, 'drive.usercontent.google.com');
  assert.deepEqual(Object.keys(pictureStandIns(`a,${FILE}\nb,${FILE}\nc,other.webp`)), [FILE]);
});

test('a gone or wrong file is its own problem; a held-back download is tried again, then stops the import', async () => {
  const get =
    (...answers) =>
    async () =>
      answers.shift();
  assert.deepEqual((await fetchPicture(FILE, { get: get(reply(404)), wait })).problem, '雲端找不到這張圖');
  assert.match((await fetchPicture(FILE, { get: get(reply(200, 'GIF89a-not-a-webp')), wait })).problem, /不是 WebP/);
  const big = Buffer.concat([webp, Buffer.alloc(1_000_000)]);
  assert.match((await fetchPicture(FILE, { get: get(reply(200, big)), wait })).problem, /1 MB/);
  const page = () => reply(200, '<html>', 'text/html');
  assert.equal((await fetchPicture(FILE, { get: get(page(), reply(429), reply(200)), wait })).sha256.length, 64);
  await assert.rejects(fetchPicture(FILE, { get: async () => reply(403, '', 'text/html'), wait }), /HTTP 403/);
});

test('work runs a few at a time and keeps its order', async () => {
  let now = 0;
  let most = 0;
  const out = await inParallel(
    [5, 1, 3, 2, 4],
    async (n) => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, n));
      now--;
      return n * 2;
    },
    2,
  );
  assert.deepEqual(out, [10, 2, 6, 4, 8]);
  assert.equal(most, 2);
});

test('the API refusing one file leaves out that question; any other failure stops', async () => {
  const q = { key: 'p1', media: { file: FILE, alt: 'x' }, text: { canonical: '甲乙', aliases: [] } };
  const deps = {
    known: new Map(),
    download: async () => ({ bytes: webp, sha256: 'a' }),
    shrink: async (b) => b,
    newId: () => 'id',
    rightsRef: () => 'r',
  };
  const out = await pictureRows([q], {
    ...deps,
    store: async () => ({ ok: false, status: 400, error: { message: 'size' } }),
  });
  assert.deepEqual([out.questions, out.left], [[], ['p1：圖片沒有通過檢查：size']]);
  await assert.rejects(pictureRows([q], { ...deps, store: async () => ({ ok: false, status: 503 }) }), /媒體庫/);
});

test('a picture that cannot be opened is left out, and one that would grow is kept as it came', async () => {
  const q = { key: 'p1', media: { file: FILE, alt: 'x' }, text: { canonical: '甲乙', aliases: [] } };
  const out = await pictureRows([q], {
    known: new Map(),
    download: async () => ({ bytes: webp, sha256: 'a' }),
    shrink: async () => {
      throw new Error('bad header');
    },
    store: () => assert.fail(),
  });
  assert.deepEqual(out.left, ['p1：圖片打不開：bad header']);
  const calls = [];
  const fake = (result) => () => ({
    resize(o) {
      calls.push(o);
      return this;
    },
    webp() {
      return this;
    },
    toBuffer: async () => result,
  });
  const small = Buffer.from('x');
  assert.equal(await shrinkPicture(fake(small), webp), small);
  assert.equal(await shrinkPicture(fake(Buffer.alloc(99)), webp), webp);
  assert.equal(calls[0].withoutEnlargement, true);
  assert.throws(() => directusSharp(['/nowhere/cli.js']), /圖片壓縮工具/);
});
