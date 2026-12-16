import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeRealProgress, resolveLoadingTier } from './loading.logic';

describe('branded loading route wiring', () => {
  it('uses the original thinking corgi in full-screen loads, with local tips and recovery', () => {
    const loading = readFileSync(new URL('../components/loading.tsx', import.meta.url), 'utf8');
    const branded = loading.slice(
      loading.indexOf('export function FullScreenLoading'),
      loading.indexOf('export function GamePrepScreen'),
    );
    expect(branded).toContain('<LoadingView text={title}');
    expect(branded).not.toContain('<ActivityIndicator');
    expect(branded).toContain('pickLoadingTrivia');
    const route = readFileSync(new URL('../../app/run/[runId].tsx', import.meta.url), 'utf8');
    expect(route).toContain('onCancel={leaveLoading}');
    expect(route).toMatch(/const leaveLoading = .*?loadRequest\.current\?\.abort\(\)/s);
  });

  it('uses real byte totals and moves from server status to recovery at ten seconds', () => {
    expect(computeRealProgress(80, null)).toEqual({ indeterminate: true, ratio: null });
    expect(computeRealProgress(80, 200)).toEqual({ indeterminate: false, ratio: 0.4 });
    expect(resolveLoadingTier(9999)).toBe('STATUS');
    expect(resolveLoadingTier(10000)).toBe('TIMEOUT_RECOVERY');
  });
});
