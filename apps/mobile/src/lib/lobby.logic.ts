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
