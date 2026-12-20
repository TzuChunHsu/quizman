import { describe, expect, it } from 'vitest';
import { seasonRemaining, loginWindow, resolveScheme } from './lobby.logic';
import { parseExperience, shouldShowSupplyPopup } from './experience';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

describe('P0 lobby', () => {
  it('rounds remaining season time up without showing stale or invented dates', () => {
    const now = Date.parse('2026-12-20T00:00:00Z');
    const at = (ms: number) => seasonRemaining(new Date(now + ms).toISOString(), now);
    expect(seasonRemaining(undefined, now)).toBeNull();
    expect(seasonRemaining('invalid', now)).toBeNull();
    expect(at(0)).toBe('賽季已結束');
    expect(at(1)).toBe('剩 1 分鐘');
    expect(at(3600000)).toBe('剩 1 小時');
    expect(at(86400001)).toBe('剩 2 天');
  });
  it('resolves appearance on launch, system change and manual override', () => {
    expect(resolveScheme(undefined, null)).toBe('dark');
    expect(resolveScheme('system', 'light')).toBe('dark');
    expect(resolveScheme('dark', 'light')).toBe('dark');
    expect(resolveScheme('light', 'dark')).toBe('light');
  });
  it('consumes just one opportunity per authenticated launch', () => {
    const gate = loginWindow();
    expect(gate.consume()).toBe(false);
    gate.reset(true);
    expect(gate.consume()).toBe(true);
    expect(gate.consume()).toBe(false);
    gate.reset(false);
    expect(gate.consume()).toBe(false);
    gate.reset(true);
    expect(gate.consume()).toBe(true);
  });
  it('expires even when the first route never mounted the lobby', () => {
    let now = 1000;
    const gate = loginWindow(() => now);
    gate.reset(true);
    now += 30000;
    expect(gate.consume()).toBe(false);
    gate.reset(true);
    now += 100;
    expect(gate.consume()).toBe(true);
  });
  it('caps a permissive CMS configuration and never overlaps an announcement', () => {
    const settings = parseExperience({
      today: '2026-12-19',
      supplyPopup: { maxPerDay: 5, deferToAnnouncements: false },
    });
    const input = {
      settings,
      supply: { claimedToday: false, nextDay: 1 },
      isGuest: false,
      announcementOpen: false,
      shownToday: 0,
    };
    expect(shouldShowSupplyPopup(input)).toBe(true);
    expect(shouldShowSupplyPopup({ ...input, shownToday: 1 })).toBe(false);
    expect(shouldShowSupplyPopup({ ...input, announcementOpen: true })).toBe(false);
    expect(shouldShowSupplyPopup({ ...input, isGuest: true })).toBe(false);
    expect(shouldShowSupplyPopup({ ...input, supply: null })).toBe(false);
  });
  it('checks all production assets and locked derivatives against the manifest', () => {
    const base = join(__dirname, '../../assets');
    const files = JSON.parse(readFileSync(join(base, 'BUNDLED_MANIFEST.json'), 'utf8')).files as {
      path: string;
      sha256: string;
      bytes: number;
    }[];
    const p0 = files.filter((f) => f.path.startsWith('p0/'));
    expect(p0).toHaveLength(28);
    expect(p0.filter((f) => f.path.includes('/mode-'))).toHaveLength(5);
    for (const f of p0) {
      const b = readFileSync(join(base, f.path));
      expect(b.length).toBe(f.bytes);
      expect(createHash('sha256').update(b).digest('hex')).toBe(f.sha256);
    }
  });
});
