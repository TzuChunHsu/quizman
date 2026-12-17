// What the runtime smoke test asks each Worker (tools/deploy/runtime-smoke.mjs). Each expect returns a problem or null.
const secret = (c) => c.repeat(48);

export const SMOKE_SECRETS = {
  'services/api': {
    PUBLISH_SIGNING_SECRET: secret('p'),
    SERVICE_SIGNING_SECRET: secret('s'),
    TICKET_SECRET: secret('t'),
    REVENUECAT_WEBHOOK_AUTH: secret('r'),
    MEDIA_SIGNING_SECRET: secret('m'),
  },
  'services/realtime': { SERVICE_SIGNING_SECRET: secret('s'), TICKET_SECRET: secret('t') },
  'services/cms': {
    DIRECTUS_KEY: secret('k'),
    DIRECTUS_SECRET: secret('d'),
    KA_PUBLISH_SIGNING_SECRET: secret('p'),
    CMS_DB_PASSWORD: secret('c'),
    CMS_R2_ACCESS_KEY_ID: secret('a'),
    CMS_R2_SECRET_ACCESS_KEY: secret('r'),
    DIRECTUS_LICENSE_KEY: secret('l'),
  },
};

// a JWT that looks like an Access token but is signed by nobody: the Worker must refuse it before any container starts
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const FORGED_ACCESS_JWT = `${b64({ alg: 'RS256', kid: 'smoke' })}.${b64({ email: 'smoke@example.com' })}.${'x'.repeat(43)}`;

const json = (body) => {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
};

export const CHECKS = {
  'services/api': [
    {
      name: 'module starts and /health answers',
      path: '/health',
      expect: (s, b) => (s === 200 && json(b)?.data?.status === 'ok' ? null : 'expected 200 with data.status ok'),
    },
    {
      name: 'unknown route is a JSON 404, not a crash',
      path: '/nope',
      expect: (s) => (s === 404 ? null : 'expected 404'),
    },
    {
      name: 'player route without a token is refused, not a crash',
      path: '/v1/me',
      expect: (s) => (s === 401 ? null : 'expected 401'),
    },
    {
      name: 'internal route with a bad signature is refused (secrets are read)',
      path: '/internal/releases',
      init: { headers: { 'x-ka-timestamp': '1', 'x-ka-signature': 'bad' } },
      expect: (s) => (s === 401 || s === 403 ? null : 'expected 401 or 403'),
    },
    {
      // ADR 0030: the Apple library is imported lazily; a static import would stop the Worker from starting at all
      name: 'Apple verification self-test runs in the deploy bundle (real Apple chain, foreign root refused)',
      path: '/internal/iap/apple-selftest',
      sign: 'PUBLISH_SIGNING_SECRET',
      expect: (s, b) => {
        const d = json(b)?.data;
        return s === 200 && d?.realChain === 'OK' && d?.foreignRoot === 'REJECTED' && d?.ocsp === 'SKIPPED'
          ? null
          : 'expected 200 with realChain OK, foreignRoot REJECTED, ocsp SKIPPED';
      },
    },
    {
      name: 'Apple verification self-test takes no caller-supplied certificate, root or URL',
      path: '/internal/iap/apple-selftest?online=false&root=MIIB',
      sign: 'PUBLISH_SIGNING_SECRET',
      expect: (s) => (s === 400 ? null : 'expected 400'),
    },
    {
      name: '/v1/config reads the database through Hyperdrive',
      path: '/v1/config',
      needsDb: true,
      expect: (s, b) =>
        s === 200 || (s === 503 && /TEMPORARY_UNAVAILABLE/.test(b)) ? null : 'expected 200, or 503 with no release',
    },
    {
      name: 'cron handler runs',
      path: '/cdn-cgi/handler/scheduled?cron=*%2F1+*+*+*+*',
      needsDb: true,
      expect: (s) => (s === 200 ? null : 'expected 200 from the scheduled handler'),
    },
  ],
  'services/realtime': [
    {
      name: 'a plain request to a socket path asks for a websocket',
      path: '/matchmaking/TEXT_ENTRY/ws',
      expect: (s) => (s === 426 ? null : 'expected 426'),
    },
    {
      name: 'module starts and /health answers',
      path: '/health',
      expect: (s, b) => (s === 200 && json(b)?.status === 'ok' ? null : 'expected 200 {"status":"ok"}'),
    },
    {
      name: 'room socket without a ticket is refused (ticket secret is read)',
      path: '/rooms/00000000-0000-4000-8000-000000000000/ws',
      upgrade: true,
      expect: (s) => (s === 401 ? null : 'expected 401'),
    },
    {
      name: 'signed internal call reaches the room Durable Object (SQLite storage)',
      path: '/internal/rooms/00000000-0000-4000-8000-000000000000/member',
      init: { method: 'POST', body: JSON.stringify({ userId: '00000000-0000-4000-8000-000000000001' }) },
      sign: 'SERVICE_SIGNING_SECRET',
      expect: (s, b) => (s === 200 && json(b)?.member === false ? null : 'expected 200 {"member":false}'),
    },
    {
      name: 'internal room call with a bad signature is refused',
      path: '/internal/rooms/00000000-0000-4000-8000-000000000000/init',
      init: { method: 'POST', body: '{}', headers: { 'X-KA-Timestamp': '1', 'X-KA-Signature': 'bad' } },
      expect: (s) => (s === 401 || s === 404 ? null : 'expected 401'),
    },
  ],
  // The container itself is not started here (no Docker in Workers Builds or this test); the gate in front of it is.
  'services/cms': [
    {
      name: 'module starts and a request without an Access token is refused (Access settings are read)',
      path: '/',
      expect: (s, b) => (s === 401 && /missing Access token/.test(b) ? null : 'expected 401 missing Access token'),
    },
    {
      name: 'a forged Access token is refused',
      path: '/admin',
      init: { headers: { 'Cf-Access-Jwt-Assertion': FORGED_ACCESS_JWT } },
      expect: (s, b) => (s === 401 && /invalid Access token/.test(b) ? null : 'expected 401 invalid Access token'),
    },
  ],
  'apps/invite-web': [
    {
      name: 'module starts and / answers',
      path: '/',
      expect: (s, b) => (s === 200 && b === 'QuizMan 考考你' ? null : 'expected 200 QuizMan 考考你'),
    },
    {
      name: 'an invite link renders the HTML page',
      path: '/r/ABC234',
      expect: (s, b) =>
        s === 200 &&
        b.includes('<html') &&
        b.includes('QuizMan 考考你') &&
        b.includes('ABC234') &&
        b.includes('href="knowledgearena://')
          ? null
          : 'expected a branded invitation with a room code and app link',
    },
    {
      name: 'app link files are served',
      path: '/.well-known/assetlinks.json',
      expect: (s, b) => (s === 200 && Array.isArray(json(b)) ? null : 'expected a JSON array'),
    },
  ],
};
