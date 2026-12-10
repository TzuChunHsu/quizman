/** Password auth for the Node development server. The Worker cannot mount these routes. */
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { SignJWT, jwtVerify } from 'jose';

const derive = promisify(scrypt);
const AUDIENCE = 'authenticated';
const ACCESS_SECONDS = 600;
const SESSION_MS = 8 * 60 * 60 * 1000;
const LIMIT_WINDOW_MS = 60_000;
const MAX_SESSIONS_PER_ACCOUNT = 8;
const NO_CACHE = { 'Cache-Control': 'no-store' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface Account {
  id: string;
  email: string;
  salt: Buffer;
  passwordHash: Buffer;
}

interface Session {
  id: string;
  account: Account;
  expiresAt: number;
  refreshHash: string;
}

function readAccounts(text: string) {
  const invalid = () => new Error('Invalid DEV_LOCAL_ACCOUNTS');
  let values: unknown;
  try {
    values = JSON.parse(text);
  } catch {
    throw invalid();
  }
  if (!Array.isArray(values) || values.length === 0 || values.length > 16) throw invalid();
  const accounts = new Map<string, Account>();
  const ids = new Set<string>();
  for (const value of values) {
    if (!value || typeof value !== 'object') throw invalid();
    const { id, email, salt, passwordHash } = value as Record<string, unknown>;
    if (
      typeof id !== 'string' ||
      !UUID.test(id) ||
      ids.has(id.toLowerCase()) ||
      typeof email !== 'string' ||
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+$/.test(email) ||
      accounts.has(email.toLowerCase()) ||
      typeof salt !== 'string' ||
      !/^(?:[a-f0-9]{2}){16,64}$/i.test(salt) ||
      typeof passwordHash !== 'string' ||
      !/^[a-f0-9]{128}$/i.test(passwordHash)
    )
      throw invalid();
    ids.add(id.toLowerCase());
    accounts.set(email.toLowerCase(), {
      id: id.toLowerCase(),
      email,
      salt: Buffer.from(salt, 'hex'),
      passwordHash: Buffer.from(passwordHash, 'hex'),
    });
  }
  return accounts;
}

function rateLimited() {
  return Response.json(
    { code: 429, error_code: 'over_request_rate_limit', msg: 'Too many requests' },
    {
      status: 429,
      headers: { ...NO_CACHE, 'Retry-After': '60' },
    },
  );
}

function authError(status: number, code: string, message: string) {
  return Response.json({ code: status, error_code: code, msg: message }, { status, headers: NO_CACHE });
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  try {
    const chunks = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

const hashRefresh = (token: string) => createHash('sha256').update(token).digest('hex');

export function createLocalAuth(options: {
  accounts?: string;
  issuer?: string;
  secret?: string;
}): (request: Request) => Promise<Response> | undefined {
  if (options.accounts === undefined) return () => undefined;
  const { issuer, secret } = options;
  if (!issuer || !secret || Buffer.byteLength(secret) < 32)
    throw new Error('Local auth requires JWT_ISSUER and a strong SUPABASE_JWT_SECRET');
  const key = new TextEncoder().encode(secret);
  const accounts = readAccounts(options.accounts);
  const sessions = new Map<string, Session>();
  const refreshSessions = new Map<string, Session>();
  const startedAt = new Date().toISOString();
  const unknownAccount = { salt: randomBytes(16), passwordHash: randomBytes(64) };
  // Keys come only from configured account IDs and fixed buckets, even for unknown emails and random tokens.
  const attempts = new Map<string, { start: number; count: number }>();

  function allowed(bucket: string, limit: number) {
    const now = Date.now();
    const rate = attempts.get(bucket);
    if (!rate || now - rate.start >= LIMIT_WINDOW_MS) {
      attempts.set(bucket, { start: now, count: 1 });
      return true;
    }
    if (rate.count >= limit) return false;
    rate.count++;
    return true;
  }

  function user(account: Account) {
    return {
      id: account.id,
      email: account.email,
      aud: AUDIENCE,
      role: AUDIENCE,
      created_at: startedAt,
      updated_at: startedAt,
      confirmed_at: startedAt,
      email_confirmed_at: startedAt,
      app_metadata: { provider: 'email', providers: ['email'] },
      user_metadata: { email: account.email },
      identities: [],
      is_anonymous: false,
    };
  }

  function revoke(session: Session) {
    sessions.delete(session.id);
    refreshSessions.delete(session.refreshHash);
  }

  function prune(now: number) {
    for (const session of sessions.values()) if (session.expiresAt <= now) revoke(session);
  }

  async function issue(session: Session) {
    const now = Date.now();
    const issuedAt = Math.floor(now / 1000);
    const expiresAt = Math.min(issuedAt + ACCESS_SECONDS, Math.floor(session.expiresAt / 1000));
    const refreshToken = randomBytes(32).toString('base64url');
    // Rotate synchronously so two refresh requests cannot both redeem an old token.
    refreshSessions.delete(session.refreshHash);
    session.refreshHash = hashRefresh(refreshToken);
    refreshSessions.set(session.refreshHash, session);
    const accessToken = await new SignJWT({
      role: AUDIENCE,
      is_anonymous: false,
      email: session.account.email,
      session_id: session.id,
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(issuer!)
      .setAudience(AUDIENCE)
      .setSubject(session.account.id)
      .setIssuedAt(issuedAt)
      .setExpirationTime(expiresAt)
      .setJti(randomUUID())
      .sign(key);
    return Response.json(
      {
        access_token: accessToken,
        token_type: 'bearer',
        expires_in: expiresAt - issuedAt,
        expires_at: expiresAt,
        refresh_token: refreshToken,
        user: user(session.account),
      },
      { headers: NO_CACHE },
    );
  }

  async function authenticate(request: Request, grant: string | null) {
    if (grant !== 'password' && grant !== 'refresh_token')
      return authError(400, 'validation_failed', 'Unsupported grant type');
    if (!allowed(`grant:${grant}`, grant === 'password' ? 30 : 120)) return rateLimited();
    const body = await readBody(request);
    if (!body) return authError(400, 'validation_failed', 'Invalid request body');
    prune(Date.now());
    if (grant === 'refresh_token') {
      const token = body.refresh_token;
      const session =
        typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token)
          ? refreshSessions.get(hashRefresh(token))
          : undefined;
      if (!session) return authError(400, 'refresh_token_not_found', 'Invalid refresh token');
      return allowed(`refresh:${session.account.id}`, 30) ? issue(session) : rateLimited();
    }

    const { email, password } = body;
    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      email.length > 254 ||
      Buffer.byteLength(password) > 512
    )
      return authError(400, 'validation_failed', 'Email and password are required');
    const account = accounts.get(email.trim().toLowerCase());
    if (!allowed(`password:${account?.id ?? 'unknown'}`, 8)) return rateLimited();
    const credentials = account ?? unknownAccount;
    const actual = (await derive(password, credentials.salt, 64)) as Buffer;
    if (!timingSafeEqual(actual, credentials.passwordHash) || !account)
      return authError(400, 'invalid_credentials', 'Invalid login credentials');

    const live = [...sessions.values()].filter((session) => session.account.id === account.id);
    if (live.length >= MAX_SESSIONS_PER_ACCOUNT) revoke(live[0]!);
    const session = { id: randomUUID(), account, expiresAt: Date.now() + SESSION_MS, refreshHash: '' };
    sessions.set(session.id, session);
    return issue(session);
  }

  async function currentSession(request: Request) {
    const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token || token.length > 4096) return undefined;
    try {
      const { payload } = await jwtVerify(token, key, { issuer, audience: AUDIENCE, algorithms: ['HS256'] });
      if (typeof payload.session_id !== 'string' || payload.role !== AUDIENCE) return undefined;
      prune(Date.now());
      const session = sessions.get(payload.session_id);
      return session?.account.id === payload.sub ? session : undefined;
    } catch {
      return undefined;
    }
  }

  async function manageSession(request: Request, scope: string) {
    const session = await currentSession(request);
    if (!session) return authError(401, 'session_not_found', 'Session not found');
    if (request.method === 'GET') return Response.json(user(session.account), { headers: NO_CACHE });
    if (!['local', 'global', 'others'].includes(scope))
      return authError(400, 'validation_failed', 'Invalid sign-out scope');
    if (scope === 'local') revoke(session);
    else {
      for (const other of sessions.values()) {
        if (other.account.id === session.account.id && (scope === 'global' || other.id !== session.id)) revoke(other);
      }
    }
    return new Response(null, { status: 204, headers: NO_CACHE });
  }

  return (request) => {
    const url = new URL(request.url);
    switch (`${request.method} ${url.pathname}`) {
      case 'GET /auth/v1/health':
        return Promise.resolve(Response.json({ status: 'ok' }, { headers: NO_CACHE }));
      case 'POST /auth/v1/token':
        return authenticate(request, url.searchParams.get('grant_type'));
      case 'GET /auth/v1/user':
      case 'POST /auth/v1/logout':
        return manageSession(request, url.searchParams.get('scope') ?? 'global');
      default:
        return undefined;
    }
  };
}
