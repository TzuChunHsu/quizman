/**
 * Invite landing page (plan §03.3 好友房邀請, T04-07). Serves:
 *  - /.well-known/apple-app-site-association and /.well-known/assetlinks.json (universal / app links)
 *  - /r/<CODE>?t=<token> → minimal page: "open in app" + store links. No tracking, no third-party scripts,
 *    noindex, strict CSP. The code is validated; nothing user-controlled is reflected unescaped.
 */
export interface InviteEnv {
  APPLE_APP_IDS: string;
  ANDROID_PACKAGE: string;
  ANDROID_SHA256_FINGERPRINTS: string;
  APP_STORE_URL: string;
  PLAY_STORE_URL: string;
}

const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
const TOKEN_RE = /^[a-f0-9]{32}$/;

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function aasa(env: InviteEnv) {
  const appIDs = env.APPLE_APP_IDS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return { applinks: { details: [{ appIDs, components: [{ '/': '/r/*', comment: 'room invites' }] }] } };
}

export function assetLinks(env: InviteEnv) {
  const fps = env.ANDROID_SHA256_FINGERPRINTS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: env.ANDROID_PACKAGE, sha256_cert_fingerprints: fps },
    },
  ];
}

export function invitePage(env: InviteEnv, code: string, token: string | null): string {
  const deep = `knowledgearena://r/${code}${token ? `?t=${token}` : ''}`;
  const store = [
    env.APP_STORE_URL && `<a href="${esc(env.APP_STORE_URL)}">App Store</a>`,
    env.PLAY_STORE_URL && `<a href="${esc(env.PLAY_STORE_URL)}">Google Play</a>`,
  ]
    .filter(Boolean)
    .join(' · ');
  return `<!doctype html><html lang="zh-Hant-TW"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>知識競技場｜好友房邀請</title><meta name="robots" content="noindex,nofollow">
<style>body{font-family:system-ui,-apple-system,"PingFang TC","Noto Sans TC",sans-serif;background:#FBF8F1;color:#1F2933;margin:0;padding:32px;text-align:center}
.code{font-size:40px;letter-spacing:8px;font-weight:800;color:#C62828;border:3px solid #C62828;display:inline-block;padding:8px 16px;border-radius:12px;transform:rotate(-3deg)}
a.btn{display:block;margin:24px auto;max-width:320px;padding:14px;border-radius:10px;background:#1F2933;color:#fff;text-decoration:none;font-weight:700}</style></head>
<body><h1>朋友邀請你一起考試！</h1><p>房號</p><div class="code">${esc(code)}</div>
<a class="btn" href="${esc(deep)}">在 App 中開啟</a><p>還沒安裝？${store || '即將上架'}</p>
<p style="color:#52606D;font-size:13px">房號 10 分鐘內有效。本頁不收集任何個人資料。</p></body></html>`;
}

export default {
  async fetch(req: Request, env: InviteEnv): Promise<Response> {
    const url = new URL(req.url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('method not allowed', { status: 405 });
    if (url.pathname === '/.well-known/apple-app-site-association' || url.pathname === '/apple-app-site-association') {
      return Response.json(aasa(env), { headers: { 'Cache-Control': 'public, max-age=3600' } });
    }
    if (url.pathname === '/.well-known/assetlinks.json')
      return Response.json(assetLinks(env), { headers: { 'Cache-Control': 'public, max-age=3600' } });
    const m = /^\/r\/([^/]+)$/.exec(url.pathname);
    if (m) {
      const code = decodeURIComponent(m[1]!).toUpperCase();
      if (!CODE_RE.test(code)) return new Response('invalid invite', { status: 404, headers: SECURITY_HEADERS });
      const t = url.searchParams.get('t');
      return new Response(invitePage(env, code, t && TOKEN_RE.test(t) ? t : null), {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS },
      });
    }
    if (url.pathname === '/')
      return new Response('知識競技場', {
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS },
      });
    return new Response('not found', { status: 404, headers: SECURITY_HEADERS });
  },
};
