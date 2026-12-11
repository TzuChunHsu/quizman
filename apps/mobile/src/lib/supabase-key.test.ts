import { describe, expect, it } from 'vitest';
import { pickSupabaseKey } from './supabase-key.logic';

const jwt = (payload: object) => ['e30', Buffer.from(JSON.stringify(payload)).toString('base64url'), 'sig'].join('.');

describe('pickSupabaseKey', () => {
  it('prefers the publishable key and falls back to the legacy anon key', () => {
    expect(pickSupabaseKey('sb_publishable_abc', jwt({ role: 'anon' }))).toBe('sb_publishable_abc');
    expect(pickSupabaseKey('', jwt({ role: 'anon' }))).toBe(jwt({ role: 'anon' }));
    expect(pickSupabaseKey(undefined, undefined)).toBe('');
  });

  it('refuses secret and service_role keys', () => {
    expect(() => pickSupabaseKey('sb_secret_abc', undefined)).toThrow(/secret key/);
    expect(() => pickSupabaseKey(undefined, jwt({ role: 'service_role' }))).toThrow(/service_role/);
  });
});
