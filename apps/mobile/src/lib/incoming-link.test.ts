import { describe, expect, it } from 'vitest';
import { isAuthCallback, pageForLink } from './incoming-link.logic';

describe('links that open the app', () => {
  it('knows the sign-in redirect in every form the system sends it', () => {
    for (const url of [
      'knowledgearena:///auth-callback?code=18651ef6-b9cc-4f0f-b1c9-ceb4956a33dd',
      'knowledgearena://auth-callback?code=abc',
      'knowledgearena://auth-callback#error_code=identity_already_exists',
      'knowledgearena://auth-callback',
      '/auth-callback?code=abc',
    ])
      expect(isAuthCallback(url), url).toBe(true);
  });

  it('keeps the player on the page where the sign-in started', () => {
    expect(pageForLink('knowledgearena:///auth-callback?code=abc', false)).toBeNull();
  });

  it('opens the home page when the app was closed during the sign-in', () => {
    expect(pageForLink('knowledgearena:///auth-callback?code=abc', true)).toBe('/');
  });

  it('leaves every other link alone', () => {
    for (const url of [
      'knowledgearena:///r/ABC123',
      'https://invite.example.com/f/QM1234?next=auth-callback',
      'https://invite.example.com/auth-callback-help',
      'knowledgearena:///',
      '/settings',
    ]) {
      expect(pageForLink(url, false)).toBe(url);
      expect(pageForLink(url, true)).toBe(url);
    }
  });
});
