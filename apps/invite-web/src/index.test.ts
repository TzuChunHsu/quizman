import { describe, expect, it } from 'vitest';
import worker, { aasa, assetLinks, type InviteEnv } from './index';

const env: InviteEnv = {
  APPLE_APP_IDS: 'TEAM.com.example.app',
  ANDROID_PACKAGE: 'com.example.app',
  ANDROID_SHA256_FINGERPRINTS: 'AA:BB',
  APP_STORE_URL: '',
  PLAY_STORE_URL: 'https://play.google.com/store/apps/details?id=com.example.app',
};
const get = (p: string) => worker.fetch(new Request(`https://invite.test${p}`), env);

describe('invite web', () => {
  it('serves AASA and assetlinks', async () => {
    expect(aasa(env).applinks.details[0]!.appIDs).toEqual(['TEAM.com.example.app']);
    expect(assetLinks(env)[0]!.target.sha256_cert_fingerprints).toEqual(['AA:BB']);
    expect((await get('/.well-known/apple-app-site-association')).status).toBe(200);
  });
  it('renders a valid invite with deep link and strict headers', async () => {
    const r = await get('/r/abcdef?t=' + 'a'.repeat(32));
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain('prefers-color-scheme:dark');
    expect(r.headers.get('Cache-Control')).toBe('no-store');
    expect(html).not.toContain('10 分鐘');
    expect(html).toContain('knowledgearena://r/ABCDEF?t=' + 'a'.repeat(32));
    expect(r.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    expect(r.headers.get('X-Robots-Tag')).toContain('noindex');
  });
  it('rejects bad codes and drops malformed tokens (no reflection)', async () => {
    expect((await get('/r/%3Cscript%3E')).status).toBe(404);
    expect((await get('/r/%E0%A4%A')).status).toBe(404);
    expect((await get('/r/ABCDE0')).status).toBe(404); // 0 is not in the alphabet
    const html = await (await get('/r/ABCDEF?t=%22%3E%3Cscript%3E')).text();
    expect(html).not.toContain('<script>');
    expect(html).toContain('knowledgearena://r/ABCDEF"');
  });
});
