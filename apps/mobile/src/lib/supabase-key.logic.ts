/**
 * Which Supabase key the app ships with. New projects (quizman-staging) issue a publishable key (`sb_publishable_…`);
 * older ones only have the legacy anon JWT. Either is public by design. A secret key (`sb_secret_…`) or a
 * service_role JWT bypasses RLS and must never be in an app bundle, so the app refuses to start with one.
 */
export function pickSupabaseKey(publishable: string | undefined, legacyAnon: string | undefined): string {
  const key = (publishable || legacyAnon || '').trim();
  if (key.startsWith('sb_secret_')) throw new Error('Supabase secret key in app config: use the publishable key');
  if (jwtRole(key) === 'service_role')
    throw new Error('Supabase service_role key in app config: use the publishable key');
  return key;
}

function jwtRole(key: string): string | null {
  const parts = key.split('.');
  if (parts.length !== 3) return null;
  try {
    const b64 = (parts[1] ?? '').replace(/-/g, '+').replace(/_/g, '/');
    const json = JSON.parse(globalThis.atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))) as { role?: unknown };
    return typeof json.role === 'string' ? json.role : null;
  } catch {
    return null;
  }
}
