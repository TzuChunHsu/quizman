import { describe, expect, it } from 'vitest';
import { gateFromConfig, gateFromError, gateText, nextServiceState, semverLt } from './service-gate.logic';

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

describe('maintenance and offline states', () => {
  const base = { maintenance: false, offline: false };
  it('follows the published flag and MAINTENANCE answers', () => {
    expect(nextServiceState(base, { kind: 'config', maintenance: true }).maintenance).toBe(true);
    expect(nextServiceState({ ...base, maintenance: true }, { kind: 'config', maintenance: false }).maintenance).toBe(
      false,
    );
    expect(nextServiceState(base, { kind: 'config', maintenance: 'yes' }).maintenance).toBe(false);
    expect(nextServiceState(base, { kind: 'answer', code: 'MAINTENANCE' }).maintenance).toBe(true);
    // another error does not lift maintenance; only a config without the flag does
    expect(nextServiceState({ ...base, maintenance: true }, { kind: 'answer', code: 'CONFLICT' }).maintenance).toBe(
      true,
    );
  });
  it('shows offline after a network failure until any answer arrives', () => {
    const off = nextServiceState(base, { kind: 'network-failed' });
    expect(off.offline).toBe(true);
    expect(nextServiceState(off, { kind: 'answer', code: null }).offline).toBe(false);
  });
});
