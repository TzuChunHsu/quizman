/** 圖片授權 (ADR 0046): authors of CC BY pictures are named with a link; the page trusts nothing from a sheet. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { CREDITS_PER_PAGE, creditOf, licenceUrl } from '../src/services/image-credits';
import { setup, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('image_credits');
});
afterAll(async () => h?.close());

const add = (rights: string[]) => h.admin`
  INSERT INTO content.media_versions (media_version_id, object_key, sha256, mime, width, height, bytes, alt, rights_ref, review_status)
  SELECT gen_random_uuid(), md5(r) || md5(r) || '.webp', md5(r) || md5(r), 'image/webp', 1200, 900, 1000, '', r, 'APPROVED'
  FROM unnest(${rights}::text[]) r`;

it('reads a rights record, also when the author holds the separator or the link was cut', () => {
  expect(creditOf('CC-BY-4.0 · A · B · https://example.com/x')).toEqual({
    licence: 'CC-BY-4.0',
    author: 'A · B',
    url: 'https://example.com/x',
  });
  expect(creditOf('CC-BY-4.0 · Ann')).toEqual({ licence: 'CC-BY-4.0', author: 'Ann', url: null });
  expect(licenceUrl('CC-BY-SA-3.0')).toBe('https://creativecommons.org/licenses/by-sa/3.0/');
  expect(licenceUrl('CC0-1.0')).toBeNull();
});

it('lists CC BY pictures only, escaped, in pages', async () => {
  await add([
    'CC-BY-SA-4.0 · <script>alert(1)</script> · https://example.com/a"b',
    'CC-BY-2.0 · Bea · javascript:alert(1)',
    'CC0-1.0 · Zed · https://example.com/z',
  ]);
  const res = await h.app.request('/image-credits');
  const html = await res.text();
  expect(res.status).toBe(200);
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  expect(html).toContain('href="https://example.com/a&quot;b"');
  expect(html).not.toMatch(/<script|href="javascript|Zed|下一頁/);

  await add(Array.from({ length: CREDITS_PER_PAGE }, (_, i) => `CC-BY-4.0 · P${i} · https://example.com/${i}`));
  const one = await (await h.app.request('/image-credits?page=1')).text();
  const two = await (await h.app.request('/image-credits?page=2')).text();
  expect(one.match(/<li>/g)).toHaveLength(CREDITS_PER_PAGE);
  expect(one).toContain('?page=2');
  expect(two.match(/<li>/g)).toHaveLength(2);
  expect((await h.app.request('/image-credits?page=-3x')).status).toBe(200);
});
