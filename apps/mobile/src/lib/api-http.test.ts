import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  api,
  privatePage,
  fetchAnnouncementsPage,
  fetchHomeRepresentation,
  fetchPublicConfig,
  markAnnouncementRead,
} from './api';

const f = vi.hoisted(() => ({
  auth: undefined as ((event: string, session: { user: { id: string } } | null) => void) | undefined,
  accessToken: vi.fn(async () => 'token'),
  fetch: vi.fn<typeof fetch>(),
}));

vi.mock('expo-crypto', () => ({ randomUUID: () => 'test-uuid' }));
vi.mock('./config', () => ({ APP_CONFIG: { apiUrl: 'https://example.invalid', appVersion: '1', protocol: 1 } }));
vi.mock('./supabase', () => ({
  accessToken: f.accessToken,
  supabase: {
    auth: {
      onAuthStateChange: (callback: typeof f.auth) => {
        f.auth = callback;
      },
    },
  },
}));
vi.mock('../state/display', () => ({ useDisplay: { getState: () => ({}) } }));
vi.mock('../state/update-gate', () => ({ useUpdateGate: { getState: () => ({ set: vi.fn() }) } }));
vi.mock('../state/service', () => ({ useService: { getState: () => ({ note: vi.fn() }) } }));

const never = () => new Promise<never>(() => {});
const body = (json: Response['json'], status = 200) => ({ status, headers: new Headers(), json }) as Response;

describe('HTTP transport through the real mobile API entrypoints', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    f.fetch.mockReset();
    f.accessToken.mockReset().mockResolvedValue('token');
    vi.stubGlobal('fetch', f.fetch);
    f.auth?.('SIGNED_IN', { user: { id: 'first' } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('uses a bodyless 304 only for the same account and page', async () => {
    const signal = new AbortController().signal;
    const path = '/v1/shop/catalog?type=title';
    const page = () => new Response(JSON.stringify({ data: { items: ['one'] } }), { headers: { ETag: 'W/"abc"' } });
    f.fetch
      .mockResolvedValueOnce(page())
      .mockResolvedValueOnce(body(never, 304))
      .mockResolvedValueOnce(page())
      .mockResolvedValueOnce(page());
    const cached = await privatePage(path, signal);
    expect(await privatePage(path, signal, cached)).toBe(cached);
    await privatePage(path + '&sort=2', signal, cached);
    f.auth?.('SIGNED_IN', { user: { id: 'second' } });
    await privatePage(path, signal, cached);
    expect(f.fetch.mock.calls.map(([, o]) => new Headers(o?.headers).get('If-None-Match'))).toEqual([
      null,
      'W/"abc"',
      null,
      null,
    ]);
  });

  it.each(['headers', 'body', 'auth'] as const)('times out while waiting for %s', async (phase) => {
    if (phase === 'auth') f.accessToken.mockImplementationOnce(never);
    f.fetch.mockImplementation(() => (phase === 'headers' ? never() : Promise.resolve(body(never))));
    const check = expect(api('/v1/profile')).rejects.toMatchObject({ code: 'NETWORK' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(f.fetch).toHaveBeenCalledTimes(phase === 'auth' ? 0 : 1);
    if (phase !== 'auth') expect(f.fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    await check;
  });

  it('keeps the static display fields but replaces live switches on a matching config delta', async () => {
    const full = { staticHash: 's', config: { ui: { size: 1 }, maintenance: false, flags: { a: true } } };
    const delta = { partial: true, staticHash: 's', config: { maintenance: true, flags: {} } };
    f.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ data: delta }), { headers: { ETag: 'new' } }));
    const merged = await fetchPublicConfig({ data: full, etag: 'old' });
    expect(merged.data.config).toEqual({ ui: { size: 1 }, maintenance: true, flags: {} });
    expect(merged.etag).toBe('new');
    expect(new Headers(f.fetch.mock.calls[0]![1]?.headers).get('X-QuizMan-Static')).toBe('s');
  });

  it('times out public config body, but handles empty 304 without reading it', async () => {
    f.fetch.mockResolvedValueOnce(body(never));
    const check = expect(fetchPublicConfig()).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(10_000);
    await check;
    f.fetch.mockResolvedValueOnce(body(vi.fn(never), 304));
    await expect(fetchPublicConfig({ data: { config: 'cached' }, etag: 'tag' })).resolves.toEqual({
      data: { config: 'cached' },
      etag: 'tag',
    });
  });

  it('authenticates home revalidation and keeps the cached notices when no response body is sent', async () => {
    const previous = { data: { announcements: [] }, etag: 'W/"home-1"' };
    const json = vi.fn(never);
    f.fetch.mockResolvedValueOnce(body(json, 304));
    await expect(fetchHomeRepresentation(previous)).resolves.toEqual(previous);
    const headers = new Headers(f.fetch.mock.calls[0]?.[1]?.headers);
    expect(f.fetch.mock.calls[0]?.[0]).toBe('https://example.invalid/v1/home?preview=1');
    expect(headers.get('Authorization')).toBe('Bearer token');
    expect(headers.get('If-None-Match')).toBe(previous.etag);
    expect(json).not.toHaveBeenCalled();
  });

  it('authenticates announcement pages and cancels in-flight revalidation when accounts switch', async () => {
    const cursor = { releaseId: 'release.2', after: '00000000-0000-4000-8000-000000000001' };
    const previous = { data: { items: [], releaseId: 'release.2', nextCursor: null }, etag: 'W/"page-2"' };
    const json = vi.fn(never);
    f.fetch.mockResolvedValueOnce(body(json, 304));
    await expect(fetchAnnouncementsPage(cursor, previous)).resolves.toEqual(previous);
    const [url, init] = f.fetch.mock.calls[0]!;
    expect(url).toBe(
      'https://example.invalid/v1/announcements?releaseId=release.2&after=00000000-0000-4000-8000-000000000001',
    );
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer token');
    expect(new Headers(init?.headers).get('If-None-Match')).toBe(previous.etag);
    expect(json).not.toHaveBeenCalled();

    f.fetch.mockResolvedValueOnce(body(never));
    const pending = expect(fetchAnnouncementsPage(null)).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(0);
    f.auth?.('SIGNED_IN', { user: { id: 'second' } });
    await pending;
    expect(f.fetch.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  });

  it('marks an announcement through an authenticated idempotent PUT without a user ID', async () => {
    f.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ data: { read: true }, error: null })));
    await expect(markAnnouncementRead('release.2', 'notice')).resolves.toEqual({ read: true });
    const [url, init] = f.fetch.mock.calls[0]!;
    expect(url).toBe('https://example.invalid/v1/announcements/release.2/notice/read');
    expect(init?.method).toBe('PUT');
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer token');
  });

  it('cancels a body read on user cancellation or account change', async () => {
    f.fetch.mockResolvedValue(body(never));
    const abort = new AbortController();
    const first = expect(api('/v1/profile', { signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(0);
    abort.abort();
    await first;
    const second = expect(api('/v1/profile')).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(0);
    f.auth?.('SIGNED_IN', { user: { id: 'second' } });
    await second;
    expect(f.fetch.mock.calls.every(([, init]) => init?.signal?.aborted)).toBe(true);
  });

  it('does not replay ambiguous POST writes, and preserves a known idempotency key on a recoverable disconnect', async () => {
    f.fetch.mockResolvedValueOnce(
      body(async () => {
        throw new TypeError('body disconnected');
      }),
    );
    await expect(api('/v1/purchase', { method: 'POST', retries: 2 })).rejects.toMatchObject({ code: 'NETWORK' });
    expect(f.fetch).toHaveBeenCalledTimes(1);
    f.fetch
      .mockRejectedValueOnce(new TypeError('network disconnected'))
      .mockResolvedValueOnce(body(async () => ({ data: 'recovered' })));
    const check = expect(api('/v1/purchase', { method: 'POST', idempotencyKey: 'original' })).resolves.toBe(
      'recovered',
    );
    await vi.advanceTimersByTimeAsync(700);
    await check;
    expect(f.fetch.mock.calls.slice(1).map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))).toEqual([
      'original',
      'original',
    ]);
  });

  it('does not accept a body completing after a suspended app misses the timeout callback', async () => {
    f.fetch.mockResolvedValue(
      body(async () => {
        vi.setSystemTime(Date.now() + 10_001);
        return { data: 'late' };
      }),
    );
    await expect(api('/v1/profile')).rejects.toMatchObject({ code: 'NETWORK' });
  });
  it('retains the original transaction key for explicit recovery after a body timeout', async () => {
    f.fetch.mockResolvedValueOnce(body(never));
    const opts = { method: 'POST', idempotencyKey: 'original' } as const;
    const check = expect(api('/v1/purchase', opts)).rejects.toMatchObject({ code: 'NETWORK' });
    await vi.advanceTimersByTimeAsync(10_000);
    await check;
    expect(f.fetch).toHaveBeenCalledTimes(1);
    f.fetch.mockResolvedValueOnce(body(async () => ({ data: 'existing-result' })));
    await expect(api('/v1/purchase', opts)).resolves.toBe('existing-result');
    expect(f.fetch.mock.calls.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))).toEqual([
      'original',
      'original',
    ]);
  });

  it('recognizes a pending first release without consuming the error body', async () => {
    const json = vi.fn(never);
    f.fetch.mockResolvedValueOnce({
      ...body(json, 503),
      headers: new Headers({ 'X-QuizMan-Status': 'NO_ACTIVE_RELEASE' }),
    });
    await expect(fetchPublicConfig()).rejects.toMatchObject({ status: 503, code: 'NO_ACTIVE_RELEASE' });
    expect(json).not.toHaveBeenCalled();
  });

  it('preserves server Retry-After and does not consume an unavailable config body', async () => {
    const json = vi.fn(never);
    f.fetch.mockResolvedValueOnce({ ...body(json, 503), headers: new Headers({ 'Retry-After': '3' }) });
    await expect(fetchPublicConfig()).rejects.toMatchObject({ status: 503, retryAfterMs: 3000 });
    expect(json).not.toHaveBeenCalled();
  });

  it('does not cancel a body on a same-account token refresh', async () => {
    let finish!: (value: unknown) => void;
    f.fetch.mockResolvedValueOnce(
      body(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      ),
    );
    const pending = api('/v1/profile');
    await vi.advanceTimersByTimeAsync(0);
    f.auth?.('TOKEN_REFRESHED', { user: { id: 'first' } });
    finish({ data: 'current-account' });
    await expect(pending).resolves.toBe('current-account');
  });
});
