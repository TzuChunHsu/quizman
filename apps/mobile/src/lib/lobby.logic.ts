export function resolveScheme(preference: 'light' | 'dark' | 'system' | undefined, system: string | null | undefined) {
  return preference === 'light' || preference === 'dark' ? preference : system === 'dark' ? 'dark' : 'light';
}

// Auth changes arm one opportunity. Token refresh, navigation and midnight never arm it.
export function loginWindow() {
  let available = false;
  return {
    reset(signedIn: boolean) {
      available = signedIn;
    },
    consume() {
      const was = available;
      available = false;
      return was;
    },
  };
}
export const loginSupply = loginWindow();
