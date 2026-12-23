import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { assetIdOfShopItem, linkArt, packKey, readArtPack, readZip } from './art-pack.js';

/** A small zip writer: enough of the format for the reader, with one stored and one deflated entry. */
function zip(entries) {
  const locals = [];
  const central = [];
  let at = 0;
  for (const [name, data, deflate] of entries) {
    const body = deflate ? deflateRawSync(data) : Buffer.from(data);
    const n = Buffer.from(name);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0);
    l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(deflate ? 8 : 0, 10);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(Buffer.byteLength(data), 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(at, 42);
    locals.push(l, n, body);
    central.push(c, n);
    at += 30 + n.length + body.length;
  }
  const dir = Buffer.concat(central);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0);
  e.writeUInt16LE(entries.length, 10);
  e.writeUInt32LE(dir.length, 12);
  e.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, dir, e]);
}
const manifest = (items, rights_ref = 'docs/ASSET_RIGHTS.md#round-6') => JSON.stringify({ rights_ref, items });

test('reads stored and deflated files and refuses what is not a zip', () => {
  const files = readZip(
    zip([
      ['a.txt', 'one'],
      ['b/c.txt', 'two two two', true],
    ]),
  );
  assert.equal(files.get('a.txt').toString(), 'one');
  assert.equal(files.get('b/c.txt').toString(), 'two two two');
  assert.throws(() => readZip(Buffer.from('nope')), /不是 zip/);
});

test('turns a pack into rows and names what is missing', () => {
  const item = { asset_id: 'vs_banner-lion-dance', type: 'vs_banner', name: '舞獅對決', source: 'lion.webp' };
  const effect = {
    asset_id: 'answer_effect-stamp',
    type: 'answer_effect',
    name: '蓋章過關',
    source: 'stamp.webp',
    extras: [{ id: 'sprite', file: 'stamp.sprite.webp' }],
  };
  const good = readArtPack(
    new Map([
      ['manifest.json', Buffer.from(manifest([item, effect]))],
      ['lion.webp', Buffer.from('L')],
      ['stamp.webp', Buffer.from('S')],
      ['stamp.sprite.webp', Buffer.from('SS')],
    ]),
  );
  assert.deepEqual(good.problems, []);
  assert.equal(good.items[0].row.rights_ref, 'docs/ASSET_RIGHTS.md#round-6');
  assert.equal(good.items[1].extras[0].key, packKey('answer_effect-stamp', 'sprite', Buffer.from('SS')));
  const bad = readArtPack(new Map([['manifest.json', Buffer.from(manifest([item, { ...effect, extras: [] }], ''))]]));
  assert.equal(bad.items.length, 0);
  assert.match(bad.problems.join('\n'), /lion\.webp[\s\S]*sprite[\s\S]*rights_ref/);
  assert.match(readArtPack(new Map()).problems[0], /manifest\.json/);
});

test('links a shop item to its newest finished pack version', () => {
  const src = new Map([
    ['p1', packKey('frame-legendary-154', 'master', Buffer.from('x'))],
    ['p2', packKey('vs_banner-lion-dance', 'master', Buffer.from('x'))],
    ['p3', packKey('vs_banner-ink-duel', 'master', Buffer.from('x'))],
    ['hand', 'uploaded by hand'],
  ]);
  const a = (id, asset_id, version, status, job_status, source, extra = {}) => ({
    id,
    asset_id,
    type: asset_id.split('-')[0],
    version,
    status,
    job_status,
    source,
    ...extra,
  });
  const assets = [
    a('f1', 'frame-legendary-154', 1, 'approved', 'done', 'hand'),
    a('f2', 'frame-legendary-154', 2, 'draft', 'done', 'p1'),
    a('b1', 'vs_banner-lion-dance', 1, 'draft', 'queued', 'p2'),
    a('b2', 'vs_banner-ink-duel', 1, 'draft', 'done', 'p3', { size_report: { over: true } }),
    a('d1', 'avatar-mine', 1, 'draft', 'done', 'hand'),
  ];
  const shop = [
    {
      id: 'frame-legendary-154',
      type: 'frame',
      status: 'approved',
      asset_id: 'frame-legendary-154',
      asset_version: 'f1',
    },
    { id: 'vs-banner-lion-dance', type: 'vs_banner', status: 'draft', asset_id: 'vs-banner-lion-dance' },
    { id: 'avatar-mine', type: 'avatar', status: 'draft', asset_id: 'avatar-mine' },
  ];
  assert.equal(assetIdOfShopItem(shop[1]), 'vs_banner-lion-dance');
  assert.deepEqual(linkArt(assets, shop, src), {
    approve: ['f2'],
    link: [{ item: 'frame-legendary-154', version: 'f2' }],
    rendering: 1,
    failed: ['vs_banner-ink-duel'],
  });
  // once an editor links something newer by hand, the pack leaves it alone
  assets.push(a('f3', 'frame-legendary-154', 3, 'approved', 'done', 'hand'));
  assert.deepEqual(linkArt(assets, [{ ...shop[0], asset_version: 'f3' }], src).link, []);
});
