/**
 * Update gate (NEW-UI-13): the published config's minimum app version and protocol, or a CLIENT_TOO_OLD answer from
 * any API call, put a full-screen "please update" in front of the app. Pure, unit-tested in service-gate.test.ts.
 */
export interface UpdateGate {
  reason: 'VERSION' | 'PROTOCOL';
  current: string;
  required: string;
}

const SEMVER = /^\d+\.\d+\.\d+$/;

/** a < b for x.y.z versions; anything that is not x.y.z compares as not older, like the server does */
export function semverLt(a: string, b: string): boolean {
  if (!SEMVER.test(a) || !SEMVER.test(b)) return false;
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i]! < pb[i]!;
  return false;
}

export function gateFromConfig(cfg: unknown, app: { version: string; protocol: number }): UpdateGate | null {
  if (!cfg || typeof cfg !== 'object') return null;
  const c = cfg as { minClientVersion?: unknown; minProtocol?: unknown };
  if (typeof c.minClientVersion === 'string' && semverLt(app.version, c.minClientVersion))
    return { reason: 'VERSION', current: app.version, required: c.minClientVersion };
  if (typeof c.minProtocol === 'number' && app.protocol < c.minProtocol)
    return { reason: 'PROTOCOL', current: String(app.protocol), required: String(c.minProtocol) };
  return null;
}

/** CLIENT_TOO_OLD from the API carries details.minClientVersion when the version (not the protocol) is too old. */
export function gateFromError(
  code: string,
  details: unknown,
  app: { version: string; protocol: number },
): UpdateGate | null {
  if (code !== 'CLIENT_TOO_OLD') return null;
  const min =
    details && typeof details === 'object' ? (details as { minClientVersion?: unknown }).minClientVersion : undefined;
  return typeof min === 'string'
    ? { reason: 'VERSION', current: app.version, required: min }
    : { reason: 'PROTOCOL', current: String(app.protocol), required: '' };
}

export function gateText(g: UpdateGate): { title: string; body: string } {
  return {
    title: '請更新 App',
    body:
      g.reason === 'VERSION'
        ? `這個版本（${g.current}）已不再支援，最低需要 ${g.required}。請到 App Store 或 Google Play 更新後再開啟。`
        : '這個版本與伺服器的連線方式已不再相容。請到 App Store 或 Google Play 更新後再開啟。',
  };
}

/**
 * Maintenance and offline (NEW-UI-13 states). The published config's `maintenance` flag or a MAINTENANCE answer
 * puts the 停課 screen up; a later config without the flag takes it down. A network failure shows a slim offline
 * strip until any answer arrives. The server enforces maintenance itself (lib/guards.ts); this only explains it.
 */
export interface ServiceState {
  maintenance: boolean;
  offline: boolean;
}

export type ServiceEvent =
  | { kind: 'config'; maintenance: unknown }
  | { kind: 'answer'; code: string | null }
  | { kind: 'network-failed' };

export function nextServiceState(s: ServiceState, e: ServiceEvent): ServiceState {
  switch (e.kind) {
    case 'config':
      return { maintenance: e.maintenance === true, offline: false };
    case 'answer':
      return { maintenance: e.code === 'MAINTENANCE' ? true : s.maintenance, offline: false };
    case 'network-failed':
      return { ...s, offline: true };
  }
}
