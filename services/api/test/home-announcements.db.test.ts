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
  const normal = await first.text();
  const before = JSON.parse(normal) as { data: { announcements: { title: string }[] } };
  expect(before.data.announcements).toHaveLength(20);
  expect(before.data.announcements[0]?.title).toBe('current');
  const preview = await h.app.request('/v1/home?preview=1', { headers: { Authorization: `Bearer ${jwt}` } });
  const compact = await preview.text();
  // the lobby preview keeps room for a login popup and a home banner after the board notice (operations-ready §7)
  expect(JSON.parse(compact).data.announcements).toEqual(before.data.announcements.slice(0, 3));
  expect(new TextEncoder().encode(compact).byteLength).toBeLessThan(new TextEncoder().encode(normal).byteLength / 2);
  expect(preview.headers.get('ETag')).not.toBe(first.headers.get('ETag'));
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

type AnnouncementPage = {
  data: {
    releaseId: string;
    items: { announcement_id: string; title: string; body: string }[];
    nextCursor: { releaseId: string; after: string } | null;
  };
};
const readPage = async (response: Response) => ((await response.json()) as AnnouncementPage).data;

it('pages the active release without duplicate ties, stale releases, or unpublished notices', async () => {
  await publishSynthetic(h, { releaseId: 'r-home-pages', seq: 2 }, 'r-home-1');
  const now = h.clock.now();
  const ids = Array.from({ length: 7 }, (_, i) => `00000000-0000-4000-8000-00000000000${i + 1}`);
  for (const [i, id] of ids.entries()) {
    await h.admin`
      INSERT INTO content.release_announcements (release_id, announcement_id, title, body, starts_at, ends_at, link_url)
      VALUES ('r-home-pages', ${id}, ${`page-${i}`}, 'plain text',
              ${i === 5 ? new Date(now + 10000) : i < 3 || i === 6 ? new Date(now - 1) : null},
              ${i === 1 ? new Date(now + 1) : i === 6 ? new Date(now) : null},
              'https://example.invalid/unapproved')`;
  }
  const bearer = await token(h, uid());
  const request = (url: string, etag?: string) =>
    h.app.request(`/v1/announcements${url}`, {
      headers: { Authorization: `Bearer ${bearer}`, ...(etag ? { 'If-None-Match': etag } : {}) },
    });
  expect((await h.app.request('/v1/announcements')).status).toBe(401);
  expect((await request('?limit=21')).status).toBe(400);
  expect((await request(`?after=${ids[0]}`)).status).toBe(400);
  const first = await request('?limit=2');
  expect(first.status).toBe(200);
  expect(first.headers.get('Cache-Control')).toBe('private, no-cache');
  expect(first.headers.get('Vary')).toBe('Authorization');
  const firstData = await readPage(first);
  expect(firstData.items.map((r) => r.announcement_id)).toEqual(ids.slice(0, 2));
  // V2 (0049): the stream carries the link and in-app action for the detail view
  expect(firstData.items[0]).toHaveProperty('link_url');
  const etag = first.headers.get('ETag')!;
  expect(etag).toBeTruthy();
  expect((await request('?limit=2', etag)).status).toBe(304);
  const next = '?limit=2&' + new URLSearchParams(firstData.nextCursor!);
  h.clock.advance(2); // Cursor ordering remains anchored to an expired notice without showing its body again.
  const second = await readPage(await request(next));
  expect(second.items.map((r) => r.announcement_id)).toEqual(ids.slice(2, 4));
  const third = await readPage(await request('?limit=2&' + new URLSearchParams(second.nextCursor!)));
  expect(third.items.map((r) => r.announcement_id)).toEqual(ids.slice(4, 5));
  expect(third.nextCursor).toBeNull();
  const exhausted = await request(`?releaseId=r-home-pages&after=${ids[4]}`);
  expect(exhausted.status).toBe(200);
  expect(await readPage(exhausted)).toEqual({ releaseId: 'r-home-pages', items: [], nextCursor: null });
  const scheduled = await request(`?releaseId=r-home-pages&after=${ids[5]}`);
  expect(scheduled.status).toBe(400);
  expect((await request('?releaseId=r-home-pages&after=00000000-0000-4000-8000-000000000099')).status).toBe(400);
  await publishSynthetic(h, { releaseId: 'r-home-pages-next', seq: 3 }, 'r-home-pages');
  expect((await request(next)).status).toBe(409);
  // Simulate switching the pointer in a different isolate without clearing this isolate's cache.
  await h.admin`UPDATE content.active_release SET release_id = 'r-home-pages' WHERE id = 1`;
  expect((await request(next)).status).toBe(200);
});

it('persists read state per account and release without duplicate or deleted-account rows', async () => {
  const releaseId = 'r-home-read';
  await publishSynthetic(h, { releaseId, seq: 4 }, 'r-home-pages');
  const notice = uid();
  const future = uid();
  await h.admin`INSERT INTO content.release_announcements (release_id, announcement_id, title, body, starts_at)
    VALUES (${releaseId}, ${notice}, 'Visible', 'body', NULL),
           (${releaseId}, ${future}, 'Scheduled', 'body', ${new Date(h.clock.now() + 60_000)})`;
  const [a, b] = [uid(), uid()];
  const [jwtA, jwtB] = await Promise.all([token(h, a), token(h, b)]);
  const request = (jwt: string, url = '/v1/announcements', method = 'GET', etag?: string) =>
    h.app.request(url, {
      method,
      headers: { Authorization: `Bearer ${jwt}`, ...(etag ? { 'If-None-Match': etag } : {}) },
    });
  const first = await request(jwtA);
  expect((await readPage(first)).items[0]).toMatchObject({ announcement_id: notice, read: false });
  const firstTag = first.headers.get('ETag')!;
  const path = `/v1/announcements/${releaseId}/${notice}/read`;
  expect((await h.app.request(path, { method: 'PUT' })).status).toBe(401);
  expect((await request(jwtA, `/v1/announcements/${releaseId}/${future}/read`, 'PUT')).status).toBe(404);
  expect((await request(jwtA, path.replace(releaseId, 'r-home-pages'), 'PUT')).status).toBe(409);
  const repeated = await Promise.all(Array.from({ length: 8 }, () => request(jwtA, path, 'PUT')));
  expect(repeated.map((r) => r.status)).toEqual(Array(8).fill(200));
  const refreshed = await request(jwtA, '/v1/announcements', 'GET', firstTag);
  expect(refreshed.status).toBe(200);
  expect((await readPage(refreshed)).items[0]).toMatchObject({ announcement_id: notice, read: true });
  expect((await readPage(await request(jwtB))).items[0]).toMatchObject({ announcement_id: notice, read: false });
  expect(await h.admin`SELECT user_id FROM game.announcement_reads WHERE announcement_id = ${notice}`).toEqual([
    { user_id: a },
  ]);
  const { requestDeletion } = await import('../src/services/profiles');
  await h.api.begin((tx) => requestDeletion(tx, a, h.clock.now()));
  expect(await h.admin`SELECT user_id FROM game.announcement_reads WHERE announcement_id = ${notice}`).toEqual([]);
  expect((await request(jwtA, path, 'PUT')).status).toBe(401);

  let lateWrite: Promise<Response> | undefined;
  await h.api.begin(async (tx) => {
    await requestDeletion(tx, b, h.clock.now());
    lateWrite = Promise.resolve(request(jwtB, path, 'PUT'));
    for (let i = 0; i < 100; i++) {
      const [waiting] = await h.admin`
        SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND query LIKE '%SELECT deleted_at FROM game.profiles%FOR UPDATE%'`;
      if (waiting) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('announcement writer did not reach the profile lock');
  });
  expect((await lateWrite)?.status).toBe(401);
  expect(await h.admin`SELECT user_id FROM game.announcement_reads WHERE announcement_id = ${notice}`).toEqual([]);
  const jwtC = await token(h, uid());

  await expect(
    h.admin.begin(async (tx) => {
      await tx`SET LOCAL ROLE authenticated`;
      return tx`SELECT * FROM game.announcement_reads`;
    }),
  ).rejects.toMatchObject({ code: '42501' });
  await h.admin`ALTER TABLE game.announcement_reads RENAME TO announcement_reads_test_absent`;
  try {
    expect((await readPage(await request(jwtC))).items[0]).toMatchObject({ read: null });
    expect((await request(jwtC, path, 'PUT')).status).toBe(503);
  } finally {
    await h.admin`ALTER TABLE game.announcement_reads_test_absent RENAME TO announcement_reads`;
  }
});
