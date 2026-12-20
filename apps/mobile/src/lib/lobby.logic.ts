export function resolveScheme(preference: 'light' | 'dark' | 'system' | undefined, system: string | null | undefined) {
  return preference === 'light' || preference === 'dark' ? preference : system === 'dark' ? 'dark' : 'light';
}

// Auth changes arm one opportunity. Token refresh, navigation and midnight never arm it.
export function loginWindow(clock: () => number = Date.now) {
  let until = 0;
  let available = false;
  return {
    reset(signedIn: boolean) {
      available = signedIn;
      until = clock() + 30000;
    },
    consume() {
      const was = available && clock() < until;
      available = false;
      return was;
    },
  };
}
export const loginSupply = loginWindow();

export function seasonRemaining(endsAt: string | undefined, now: number) {
  if (!endsAt) return null;
  const ms = Date.parse(endsAt) - now;
  if (!Number.isFinite(ms)) return null;
  if (ms <= 0) return '賽季已結束';
  if (ms < 3600000) return '剩 ' + Math.ceil(ms / 60000) + ' 分鐘';
  if (ms < 86400000) return '剩 ' + Math.ceil(ms / 3600000) + ' 小時';
  return '剩 ' + Math.ceil(ms / 86400000) + ' 天';
}
