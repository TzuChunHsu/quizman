import { isAuthCallback, pageForLink } from '../src/lib/incoming-link.logic';
import { finishInterruptedSignIn } from '../src/lib/supabase';

/** Every link the system opens the app with passes here before the router sees it. It must never throw. */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  if (initial && isAuthCallback(path)) finishInterruptedSignIn(path);
  return pageForLink(path, initial);
}
