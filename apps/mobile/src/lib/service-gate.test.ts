import { describe, expect, it } from 'vitest';
import { gateFromConfig, gateFromError, gateText, semverLt } from './service-gate.logic';

const app = { version: '1.2.0', protocol: 1 };

describe('update gate (NEW-UI-13)', () => {
  it('compares x.y.z versions numerically and ignores anything else, like the server', () => {
    expect(semverLt('1.2.0', '1.10.0')).toBe(true);
    expect(semverLt('1.10.0', '1.2.0')).toBe(false);
    expect(semverLt('1.2.0', '1.2.0')).toBe(false);
    expect(semverLt('dev', '9.9.9')).toBe(false);
  });

  it('reads the published minimums', () => {
    expect(gateFromConfig({ minClientVersion: '1.0.0', minProtocol: 1 }, app)).toBeNull();
    expect(gateFromConfig({ minClientVersion: '2.0.0', minProtocol: 1 }, app)).toEqual({
      reason: 'VERSION',
      current: '1.2.0',
      required: '2.0.0',
    });
    expect(gateFromConfig({ minClientVersion: '1.0.0', minProtocol: 2 }, app)?.reason).toBe('PROTOCOL');
    expect(gateFromConfig(undefined, app)).toBeNull();
  });

  it('turns CLIENT_TOO_OLD into a gate and leaves other errors alone', () => {
    expect(gateFromError('CLIENT_TOO_OLD', { minClientVersion: '2.0.0' }, app)).toEqual({
      reason: 'VERSION',
      current: '1.2.0',
      required: '2.0.0',
    });
    expect(gateFromError('CLIENT_TOO_OLD', undefined, app)?.reason).toBe('PROTOCOL');
    expect(gateFromError('MAINTENANCE', undefined, app)).toBeNull();
    expect(gateText({ reason: 'VERSION', current: '1.2.0', required: '2.0.0' }).body).toContain('最低需要 2.0.0');
  });
});
