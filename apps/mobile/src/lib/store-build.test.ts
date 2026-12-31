import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const build = require('../../app.config.js');
const input = require('../../app.json').expo;
const run = () => build({ config: structuredClone(input) });
const settings = {
  IOS_BUNDLE_ID: 'org.quizman.ios',
  ANDROID_PACKAGE: 'org.quizman.android',
  INVITE_HOST: 'invite.quizman.org',
  EXPO_PUBLIC_API_URL: 'https://api.quizman.org',
  EXPO_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
  EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  EXPO_PUBLIC_PRIVACY_URL: 'https://quizman.org/privacy',
  EXPO_PUBLIC_TERMS_URL: 'https://quizman.org/terms',
};
const token = (role: string) => ['e30', Buffer.from(JSON.stringify({ role })).toString('base64url'), 'sig'].join('.');
describe('Expo store build', () => {
  beforeEach(() => {
    vi.stubEnv('QUIZMAN_STORE_BUILD', '1');
    vi.stubEnv('EXPO_PUBLIC_LOCAL_LOGIN', undefined);
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', undefined);
    for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  it('leaves push out of a platform until its credentials exist', () => {
    vi.stubEnv('QUIZMAN_IOS_PUSH', undefined);
    vi.stubEnv('GOOGLE_SERVICES_JSON', undefined);
    const off = run();
    expect(off.plugins[0]).toBe('./plugins/without-ios-push');
    expect(off.extra.push).toEqual({ ios: false, android: false });
    expect(off.android.googleServicesFile).toBeUndefined();
    vi.stubEnv('QUIZMAN_IOS_PUSH', '1');
    vi.stubEnv('GOOGLE_SERVICES_JSON', '/tmp/google-services.json');
    const on = run();
    expect(on.plugins).not.toContain('./plugins/without-ios-push');
    expect(on.extra.push).toEqual({ ios: true, android: true });
    expect(on.android.googleServicesFile).toBe('/tmp/google-services.json');
  });
  it('compiles the mediation adapters in native CI without enabling requests', () => {
    vi.stubEnv('QUIZMAN_COMPILE_LEVELPLAY_ADAPTERS', '1');
    const config = run();
    expect(config.plugins).toContain('./plugins/with-levelplay');
    expect(config.extra.levelplay).toBeNull();
    expect(config.extra.adPublisher.ios).toBeNull();
    expect(config.extra.adPublisher.android).toBeNull();
  });
  it('keeps LevelPlay off by default, requires both platforms and rejects dual mediation', () => {
    expect(run().extra.levelplay).toBeNull();
    vi.stubEnv('QUIZMAN_LEVELPLAY_MODE', 'live');
    expect(run).toThrow('LEVELPLAY_IOS_APP_KEY');
    for (const platform of ['IOS', 'ANDROID']) {
      vi.stubEnv('LEVELPLAY_' + platform + '_APP_KEY', platform + 'AppKey');
      vi.stubEnv('LEVELPLAY_' + platform + '_UNIT', platform + 'Unit');
    }
    expect(run().plugins).toContain('./plugins/with-levelplay');
    expect(run().extra.adPublisher.ios).toBeNull();
    vi.stubEnv('QUIZMAN_ADMOB_MODE', 'live');
    expect(run).toThrow('Only one rewarded');
    vi.stubEnv('QUIZMAN_ADMOB_MODE', 'off');
    vi.stubEnv('QUIZMAN_LEVELPLAY_MODE', 'registered-test');
    expect(run).toThrow('does not match');
  });
  it('accepts registered live units and rejects a sample app, foreign publisher or duplicate placement', () => {
    vi.stubEnv('QUIZMAN_ADMOB_MODE', 'live');
    const { ios, android } = require('../../admob-public.json');
    vi.stubEnv('ADMOB_IOS_APP_ID', ios.appId);
    vi.stubEnv('ADMOB_ANDROID_APP_ID', android.appId);
    vi.stubEnv('EXPO_PUBLIC_ADMOB_IOS_UNITS', undefined);
    vi.stubEnv('EXPO_PUBLIC_ADMOB_ANDROID_UNITS', undefined);
    expect(run().extra.adPublisher.ios).toBe(ios.appId.split('~')[0]);
    for (const raw of [
      '{',
      '{}',
      JSON.stringify({ shopFreeCoins: 'ca-app-pub-0000000000000000/1234567890' }),
      JSON.stringify({ ...ios.units, shopFreeCoins: ios.units.reviveClassic }),
    ]) {
      vi.stubEnv('EXPO_PUBLIC_ADMOB_IOS_UNITS', raw);
      expect(run).toThrow('Invalid live AdMob settings for ios');
    }
    vi.stubEnv('EXPO_PUBLIC_ADMOB_IOS_UNITS', undefined);
    vi.stubEnv('ADMOB_ANDROID_APP_ID', 'ca-app-pub-3940256099942544~3347511713');
    expect(run).toThrow('Invalid live AdMob settings for android');
  });
  it('binds both platforms to the same invitation domain and keeps the path filter', () => {
    const config = run();
    expect(config.ios.bundleIdentifier).toBe(settings.IOS_BUNDLE_ID);
    expect(config.ios.associatedDomains).toEqual(['applinks:' + settings.INVITE_HOST]);
    expect(config.extra.inviteHost).toBe(settings.INVITE_HOST);
    expect(config.android.package).toBe(settings.ANDROID_PACKAGE);
    expect(config.android.intentFilters[0].data).toEqual([
      { host: settings.INVITE_HOST, scheme: 'https', pathPrefix: '/r/' },
      { host: settings.INVITE_HOST, scheme: 'https', pathPrefix: '/f/' },
    ]);
    expect(config.ios.icon).toBe(input.ios.icon);
  });
  it.each(Object.keys(settings))('requires %s', (name) => {
    vi.stubEnv(name, undefined);
    expect(run).toThrow(name);
  });
  it.each([
    ['IOS_BUNDLE_ID', input.ios.bundleIdentifier],
    ['ANDROID_PACKAGE', input.android.package],
    ['INVITE_HOST', 'invite.example.com'],
    ['EXPO_PUBLIC_API_URL', 'http://api.quizman.org'],
    ['EXPO_PUBLIC_SUPABASE_URL', 'https://127.0.0.1'],
    ['EXPO_PUBLIC_TERMS_URL', 'https://name:pass@quizman.org/terms'],
    ['EXPO_PUBLIC_SUPABASE_ANON_KEY', token('service_role')],
    ['EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_secret_fixture'],
  ])('rejects unsafe %s without logging its value', (name, value) => {
    vi.stubEnv(name, value);
    expect(run).toThrow('Missing or invalid store build setting: ' + name);
    try {
      run();
    } catch (error) {
      expect(String(error)).not.toContain(value);
    }
  });
  it('supports legacy anon-only projects', () => {
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', undefined);
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', token('anon'));
    expect(run).not.toThrow();
  });
  it('prevents local login in a store profile', () => {
    vi.stubEnv('EXPO_PUBLIC_LOCAL_LOGIN', '1');
    expect(run).toThrow('Disable local login');
  });
  it('links the store client in every build (ADR 0040)', () => {
    expect(run().plugins).toContain('expo-iap');
    expect(require('../../package.json').expo?.autolinking?.exclude).toBeUndefined();
  });
});
