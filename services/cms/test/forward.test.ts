import { describe, expect, it } from 'vitest';
import { INTERNAL_ORIGIN, fromContainerResponse, toContainerRequest, withoutAccessCookie } from '../src/forward';

const PUBLIC = 'https://quizman-cms.example.workers.dev';

describe('request to the container', () => {
  it('goes to the internal http origin with the same path, query, method, headers and body', async () => {
    const req = new Request(`${PUBLIC}/items/ka_question?filter[status][_eq]=draft&limit=5`, {
      method: 'PATCH',
      headers: {
        host: 'quizman-cms.example.workers.dev',
        cookie: 'directus_session_token=abc; CF_Authorization=jwt',
        authorization: 'Bearer t',
        'content-type': 'application/json',
        'cf-connecting-ip': '203.0.113.7',
        expect: '100-continue',
        connection: 'keep-alive',
      },
      body: JSON.stringify({ status: 'review' }),
    });
    const out = toContainerRequest(req);
    expect(out.url).toBe(`${INTERNAL_ORIGIN}/items/ka_question?filter[status][_eq]=draft&limit=5`);
    expect(new URL(out.url).protocol).toBe('http:');
    expect(out.method).toBe('PATCH');
    expect(out.redirect).toBe('manual');
    expect(out.headers.get('host')).toBeNull();
    expect(out.headers.get('cookie')).toBe('directus_session_token=abc');
    expect(out.headers.get('authorization')).toBe('Bearer t');
    expect(out.headers.get('content-type')).toBe('application/json');
    expect(out.headers.get('x-forwarded-proto')).toBe('https');
    expect(out.headers.get('x-forwarded-host')).toBe('quizman-cms.example.workers.dev');
    expect(out.headers.get('x-forwarded-for')).toBe('203.0.113.7');
    expect(out.headers.get('expect')).toBeNull();
    expect(out.headers.get('connection')).toBeNull();
    expect(await out.json()).toEqual({ status: 'review' });
  });

  it('never passes on the Access JWT, as a header or a cookie', () => {
    const jwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln';
    const out = toContainerRequest(
      new Request(`${PUBLIC}/admin`, {
        headers: { 'cf-access-jwt-assertion': jwt, cookie: `CF_Authorization=${jwt}` },
      }),
    );
    expect(out.headers.get('cf-access-jwt-assertion')).toBeNull();
    expect(out.headers.get('cookie')).toBeNull();
    expect([...out.headers].map(([k, v]) => `${k}: ${v}`).join('\n')).not.toContain(jwt);
  });

  it('keeps every other cookie, in order, whatever the spacing', () => {
    expect(withoutAccessCookie('a=1;CF_Authorization=x;  b=2 ; directus_refresh_token=r')).toBe(
      'a=1; b=2; directus_refresh_token=r',
    );
    expect(withoutAccessCookie('CF_Authorization=x')).toBeNull();
    expect(withoutAccessCookie('CF_AuthorizationX=keep; xCF_Authorization=keep')).toBe(
      'CF_AuthorizationX=keep; xCF_Authorization=keep',
    );
  });

  it('carries a binary upload byte for byte', async () => {
    const bytes = new Uint8Array(256 * 1024);
    for (let i = 0; i < bytes.length; i += 65_536) crypto.getRandomValues(bytes.subarray(i, i + 65_536));
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'image/png' }), 'a.png');
    const out = toContainerRequest(new Request(`${PUBLIC}/files`, { method: 'POST', body: form }));
    const field: unknown = (await out.formData()).get('file');
    expect(field).toBeInstanceOf(Blob);
    const back = field as Blob;
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(bytes);
    expect(back.type).toBe('image/png');
  });

  it('keeps the root path and an empty query', () => {
    expect(toContainerRequest(new Request(`${PUBLIC}/`)).url).toBe(`${INTERNAL_ORIGIN}/`);
    expect(toContainerRequest(new Request(`${PUBLIC}/admin?`)).url).toBe(`${INTERNAL_ORIGIN}/admin`);
  });
});

// The runtime has Headers.getSetCookie(); the workers-types in use don't list it yet.
const setCookies = (h: Headers): string[] => (h as Headers & { getSetCookie(): string[] }).getSetCookie();

describe('answer from the container', () => {
  it('passes a relative redirect, the status and every cookie through unchanged', () => {
    const headers = new Headers({ location: './admin' });
    headers.append('set-cookie', 'directus_session_token=a; Path=/; HttpOnly; SameSite=Lax');
    headers.append('set-cookie', 'other=b; Path=/');
    const res = new Response(null, { status: 302, headers });
    const out = fromContainerResponse(res, PUBLIC);
    expect(out).toBe(res);
    expect(setCookies(out.headers)).toHaveLength(2);
  });

  it('turns a redirect to the internal origin into the public one, cookies kept', () => {
    const headers = new Headers({ location: `${INTERNAL_ORIGIN}/admin/login?continue=%2Fadmin` });
    headers.append('set-cookie', 'a=1; Path=/');
    headers.append('set-cookie', 'b=2; Path=/');
    const out = fromContainerResponse(new Response(null, { status: 302, headers }), PUBLIC);
    expect(out.status).toBe(302);
    expect(out.headers.get('location')).toBe(`${PUBLIC}/admin/login?continue=%2Fadmin`);
    expect(setCookies(out.headers)).toEqual(['a=1; Path=/', 'b=2; Path=/']);
    expect(
      fromContainerResponse(
        new Response(null, { status: 302, headers: { location: INTERNAL_ORIGIN } }),
        PUBLIC,
      ).headers.get('location'),
    ).toBe(`${PUBLIC}/`);
  });

  it('leaves a redirect to another site alone', () => {
    const res = new Response(null, { status: 302, headers: { location: 'http://cms.example.com/x' } });
    expect(fromContainerResponse(res, PUBLIC).headers.get('location')).toBe('http://cms.example.com/x');
  });
});
