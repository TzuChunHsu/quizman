/**
 * Invite landing page (plan §03.3 好友房邀請, T04-07). Serves:
 *  - /.well-known/apple-app-site-association and /.well-known/assetlinks.json (universal / app links)
 *  - /r/<CODE>?t=<token> → minimal page: "open in app" + store links. No tracking, no third-party scripts,
 *    noindex, strict CSP. The code is validated; nothing user-controlled is reflected unescaped.
 *  - /f/<FRIENDCODE> → friend / referral code page (SOC-07). It only shows the code and how to enter it in the app:
 *    nothing is bound from the web. Adding the friend or confirming the referral happens in the app, after sign-in,
 *    with an explicit confirmation.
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
/** Same alphabet as packages/shared FRIEND_CODE_RE (no I, L, O, 0, 1). */
const FRIEND_CODE_RE = /^[A-HJKMNP-Z2-9]{8}$/;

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
  return {
    applinks: {
      details: [
        {
          appIDs,
          components: [
            { '/': '/r/*', comment: 'room invites' },
            { '/': '/f/*', comment: 'friend and referral codes' },
          ],
        },
      ],
    },
  };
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

const STYLE = `*{box-sizing:border-box}body{--bg:#f7f5ef;--ink:#162640;--muted:#475871;--line:#d4d9db;--accent:#154ec0;--paper:#fff;color-scheme:light dark;margin:0;padding:24px;min-height:100svh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:1rem/1.65 system-ui,"PingFang TC",sans-serif}
@media(prefers-color-scheme:dark){body{--bg:#10192b;--ink:#f3f6ff;--muted:#b6c4dc;--line:#3b4b62;--accent:#a4c4ff;--paper:#192740}}
main{max-width:25rem;width:100%;text-align:center}header{display:flex;align-items:center;justify-content:space-between;font-weight:800;letter-spacing:.03em}header span{font-weight:500;font-size:.88rem;color:var(--muted)}h1{font-size:clamp(1.55rem,6vw,2rem);line-height:1.3;margin:2.5rem 0 1.6rem;letter-spacing:.02em}
section{border:1px solid var(--line);border-radius:20px;padding:1.4rem 1rem;background:var(--paper)}p,small{color:var(--muted)}p{margin:0}small{display:block;margin:.9rem 0}.code{user-select:all;letter-spacing:.11em;font:800 clamp(1.75rem,9vw,2.8rem)/1.6 ui-monospace,monospace;color:var(--accent)}
a{color:var(--accent);display:inline-block;padding:.75rem .3rem}a:focus-visible{outline:3px solid var(--accent);outline-offset:4px}.btn{display:block;background:var(--ink);color:var(--bg);border-radius:14px;font-weight:700;text-decoration:none;margin-top:1.2rem;padding:1rem}`;

function storeLinks(env: InviteEnv): string {
  return [
    env.APP_STORE_URL && `<a href="${esc(env.APP_STORE_URL)}">App Store</a>`,
    env.PLAY_STORE_URL && `<a href="${esc(env.PLAY_STORE_URL)}">Google Play</a>`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function page(title: string, tag: string, heading: string, body: string, env: InviteEnv): string {
  const store = storeLinks(env);
  return `<!doctype html><html lang="zh-Hant-TW"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>QuizMan 考考你｜${title}</title><meta name="robots" content="noindex,nofollow">
<style>
${STYLE}
</style></head><body><main>
<header>QuizMan 考考你<span>${tag}</span></header>
<h1>${heading}</h1>
${body}
<p>${store || '尚未安裝？請向邀請你的朋友索取測試版資訊。'}</p>
</main></body></html>`;
}

export function invitePage(env: InviteEnv, code: string, token: string | null): string {
  const deep = `knowledgearena://r/${code}${token ? `?t=${token}` : ''}`;
  return page(
    '好友房邀請',
    '好友對戰',
    '朋友邀你來搶答',
    `<section><p>房間代碼</p><div class="code" dir="ltr">${esc(code)}</div>
<a class="btn" href="${esc(deep)}">在 App 中加入房間</a></section>
<small>無法自動開啟？請到 App 的好友房輸入上方代碼。</small>`,
    env,
  );
}

/** Friend / referral code page. Display only: the app asks the player to confirm before anything is linked. */
export function friendPage(env: InviteEnv, code: string): string {
  const deep = `knowledgearena://f/${code}`;
  return page(
    '好友碼',
    '加好友',
    '朋友邀你一起玩',
    `<section><p>好友碼</p><div class="code" dir="ltr">${esc(code)}</div>
<a class="btn" href="${esc(deep)}">在 App 中加為好友</a></section>
<small>無法自動開啟？請到 App 的「好友 › 新增好友」輸入上方好友碼。新玩家也可以在建立角色時，把它填進「推薦邀請碼（選填）」，確認後才會綁定。</small>`,
    env,
  );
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
      let code: string;
      try {
        code = decodeURIComponent(m[1]!).toUpperCase();
      } catch {
        return new Response('房間連結格式錯誤', { status: 404, headers: SECURITY_HEADERS });
      }
      if (!CODE_RE.test(code)) return new Response('房間代碼無效', { status: 404, headers: SECURITY_HEADERS });
      const t = url.searchParams.get('t');
      return new Response(invitePage(env, code, t && TOKEN_RE.test(t) ? t : null), {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS },
      });
    }
    const f = /^\/f\/([^/]+)$/.exec(url.pathname);
    if (f) {
      let code: string;
      try {
        code = decodeURIComponent(f[1]!).toUpperCase().replace(/[\s-]/g, '');
      } catch {
        return new Response('好友碼連結格式錯誤', { status: 404, headers: SECURITY_HEADERS });
      }
      if (!FRIEND_CODE_RE.test(code)) return new Response('好友碼無效', { status: 404, headers: SECURITY_HEADERS });
      return new Response(friendPage(env, code), {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS },
      });
    }
    if (url.pathname === '/')
      return new Response('QuizMan 考考你', {
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS },
      });
    return new Response('not found', { status: 404, headers: SECURITY_HEADERS });
  },
};
