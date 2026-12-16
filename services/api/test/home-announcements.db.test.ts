import { afterAll, beforeAll, expect, it } from 'vitest';
import { publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('home_announcements', { start: Date.now() });
  await publishSynthetic(h, { releaseId: 'r-home-1', seq: 1 });
});
afterAll(async () => h?.close());

it('bounds the ordered home feed and revalidates expiring and scheduled notices', async () => {
  const now = h.clock.now();
  await h.admin`
    INSERT INTO content.release_announcements (release_id, announcement_id, title, body, starts_at, ends_at)
    SELECT 'r-home-1', gen_random_uuid(), 'notice-' || n, 'text only',
      ${new Date(now - 1000)}::timestamptz - n * interval '1 second', NULL
    FROM generate_series(1, 25) AS n`;
  await h.admin`
    INSERT INTO content.release_announcements (release_id, announcement_id, title, body, starts_at, ends_at)
    VALUES ('r-home-1', gen_random_uuid(), 'current', 'current', ${new Date(now - 500)}, ${new Date(now + 1000)}),
           ('r-home-1', gen_random_uuid(), 'scheduled', 'scheduled', ${new Date(now + 1000)}, NULL)`;
  const jwt = await token(h, uid());
  const req = (tag?: string) =>
    h.app.request('/v1/home', {
      headers: { Authorization: `Bearer ${jwt}`, ...(tag ? { 'If-None-Match': tag } : {}) },
    });
  const first = await req();
  expect(first.status).toBe(200);
  const before = (await first.json()) as { data: { announcements: { title: string }[] } };
  expect(before.data.announcements).toHaveLength(20);
  expect(before.data.announcements[0]?.title).toBe('current');
  const etag = first.headers.get('ETag');
  expect(etag).toBeTruthy();
  expect(first.headers.get('Cache-Control')).toBe('private, no-cache');
  expect((await req(etag!)).status).toBe(304);

  h.clock.advance(1000);
  const changed = await req(etag!);
  expect(changed.status).toBe(200);
  expect(changed.headers.get('ETag')).not.toBe(etag);
  const after = (await changed.json()) as { data: { announcements: { title: string }[] } };
  expect(after.data.announcements[0]?.title).toBe('scheduled');
  expect(after.data.announcements.some((n) => n.title === 'current')).toBe(false);
});
