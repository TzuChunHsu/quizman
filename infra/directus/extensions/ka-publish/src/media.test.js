import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COVER,
  IMAGE_MAX_SIDE,
  mediaPlan,
  processMedia,
  QUALITIES,
  rowFields,
  sizeNote,
  TARGET_BYTES,
} from './media.js';

const file = (width, height, type = 'image/jpeg') => ({ id: 'f1', type, width, height });

test('covers are 16:9, never enlarged, and at least 640 px wide', () => {
  assert.deepEqual(mediaPlan('cover', file(4000, 3000)).outputs, [
    { role: 'cover', width: 1280, height: 720 },
    { role: 'thumb', width: 480, height: 270 },
  ]);
  // a 1000×800 photo: the 16:9 crop is 1000 wide → 992×558 (multiple of 16 keeps the height whole)
  assert.deepEqual(mediaPlan('cover', file(1000, 800)).outputs[0], { role: 'cover', width: 992, height: 558 });
  // tall picture: the crop width comes from the height
  assert.equal(mediaPlan('cover', file(900, 1600)).outputs[0].width, 896);
  assert.match(mediaPlan('cover', file(800, 300)).error, /533px/);
  assert.match(mediaPlan('cover', file(600, 600)).error, new RegExp(`${COVER.minWidth}px`));
});

test('question images keep their ratio and fit 1600 px; odd inputs are refused with a reason', () => {
  assert.deepEqual(mediaPlan('image', file(3200, 2000)).outputs, [
    { role: 'image', width: IMAGE_MAX_SIDE, height: 1000 },
  ]);
  assert.deepEqual(mediaPlan('image', file(800, 600)).outputs, [{ role: 'image', width: 800, height: 600 }]);
  assert.match(mediaPlan('image', file(800, 600, 'image/gif')).error, /不支援/);
  assert.match(mediaPlan('image', file(0, 0)).error, /尺寸/);
  assert.match(mediaPlan('cover', null).error, /不支援/);
});

test('processMedia renders each output, lowers quality until it fits, and checks what the API stored', async () => {
  const calls = [];
  const render = async (id, p) => {
    calls.push(p);
    return new Uint8Array(p.width === 1280 && p.quality > QUALITIES.at(-1) ? TARGET_BYTES + 1 : 1000);
  };
  const uploads = [];
  const upload = async (bytes) => {
    const p = calls.at(-1);
    uploads.push(bytes.length);
    return {
      ok: true,
      data: {
        objectKey: `${uploads.length}.webp`,
        sha256: 'x',
        mime: 'image/webp',
        width: p.width,
        height: p.height,
        bytes: bytes.length,
      },
    };
  };
  const r = await processMedia({ kind: 'cover', file: file(2000, 1500), render, upload });
  assert.equal(r.error, undefined);
  assert.deepEqual(
    calls.map((p) => [p.width, p.quality, p.format, p.fit]),
    [
      [1280, 82, 'webp', 'cover'],
      [1280, 72, 'webp', 'cover'],
      [1280, 62, 'webp', 'cover'],
      [480, 82, 'webp', 'cover'],
    ],
  );
  assert.deepEqual(uploads, [1000, 1000]);
  assert.equal(r.results.cover.width, 1280);
  assert.equal(r.results.thumb.width, 480);
  assert.equal(rowFields(r.results.cover, 'n').status, 'pending');

  const refused = await processMedia({
    kind: 'cover',
    file: file(2000, 1500),
    render: async () => new Uint8Array(10),
    upload: async () => ({
      ok: false,
      error: { code: 'FORBIDDEN', message: 'only active content, ops or owner staff can upload media' },
    }),
  });
  assert.match(refused.error, /上傳失敗：only active/);

  const wrongSize = await processMedia({
    kind: 'image',
    file: file(800, 600),
    render: async () => new Uint8Array(10),
    upload: async () => ({ ok: true, data: { width: 10, height: 10 } }),
  });
  assert.match(wrongSize.error, /輸出尺寸不符/);
});

test('rejects source pixel bombs before rendering and flags oversized derivatives for review', async () => {
  const rejected = await processMedia({
    kind: 'image',
    file: file(10_000, 10_000),
    render: () => assert.fail('oversized source must never reach the renderer'),
    upload: () => assert.fail('oversized source must never reach storage'),
  });
  assert.match(rejected.error, /像素過多/);
  assert.match(mediaPlan('image', file(Infinity, 1000)).error, /尺寸/);
  assert.match(sizeNote({ width: 480, height: 270, bytes: 61_000 }, 'thumb'), /超過建議大小/);
  assert.doesNotMatch(sizeNote({ width: 480, height: 270, bytes: 60_000 }, 'thumb'), /超過建議大小/);
});
