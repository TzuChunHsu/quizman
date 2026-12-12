/**
 * How a browser request that passed Cloudflare Access reaches Directus in the container, and how its answer comes back.
 *
 * The Worker receives https://<cms host>/..., but a container port only speaks plain HTTP: workerd refuses an https URL
 * with "Connecting to a container using HTTPS is not currently supported; use HTTP instead." (2026-12-12 report:
 * /server/ping answered, every page got "Directus did not answer this request"). So, as in Cloudflare's container
 * example, the request is rebuilt on the internal http origin with the same method, path, query, headers and body, and
 * without the public Host header. Directus is told what the browser used through X-Forwarded-Proto/Host/For
 * (IP_TRUST_PROXY is on), and builds its own links from PUBLIC_URL. The connection to the container never leaves
 * Cloudflare, and nothing reaches it without passing Access in the Worker first.
 */

/** The origin used for every request to the container (health check included). Never seen by a browser. */
export const INTERNAL_ORIGIN = 'http://cms';

const HOP_BY_HOP = ['expect', 'connection', 'keep-alive', 'proxy-connection'];

/**
 * Cloudflare Access's own proof of sign-in. The Worker has already checked it; Directus has no use for it, and its
 * request log redacts the Authorization and Cookie headers but not this one, so passing it on would put a signed
 * Access JWT in the container's output.
 */
const ACCESS_HEADER = 'cf-access-jwt-assertion';
const ACCESS_COOKIE = 'CF_Authorization';

/** The Cookie header without Access's cookie; null when nothing else is left. */
export function withoutAccessCookie(cookie: string): string | null {
  const kept = cookie
    .split(';')
    .map((c) => c.trim())
    .filter((c) => c !== '' && c.split('=', 1)[0]?.trim() !== ACCESS_COOKIE);
  return kept.length ? kept.join('; ') : null;
}

export function toContainerRequest(req: Request): Request {
  const pub = new URL(req.url);
  const internal = new URL(`${pub.pathname}${pub.search}`, INTERNAL_ORIGIN);
  // method, headers, body (streamed, not buffered) and signal carried over; redirects are the browser's to follow
  const forwarded = new Request(new Request(internal.toString(), req), { redirect: 'manual' });
  const h = forwarded.headers;
  h.delete('host');
  // connection-level headers belong to the hop they came on. With `Expect: 100-continue` (curl and some upload tools)
  // Directus answers 100 Continue on the container connection, and the request came back as a bare 500 (local workerd
  // + real image run, 2026-12-12); browsers do not send it, but nothing is lost by dropping it.
  for (const name of HOP_BY_HOP) h.delete(name);
  h.delete(ACCESS_HEADER);
  const cookie = h.get('cookie');
  if (cookie !== null) {
    const kept = withoutAccessCookie(cookie);
    if (kept === null) h.delete('cookie');
    else h.set('cookie', kept);
  }
  h.set('x-forwarded-proto', pub.protocol.replace(/:$/, ''));
  h.set('x-forwarded-host', pub.host);
  const client = req.headers.get('cf-connecting-ip');
  if (client) h.set('x-forwarded-for', client);
  return forwarded;
}

/**
 * Directus's answer for the browser: unchanged, except a redirect that names the internal origin, which is turned back
 * into the public one (Directus normally uses PUBLIC_URL or a relative path, so this is a safety net).
 */
export function fromContainerResponse(res: Response, publicOrigin: string): Response {
  const location = res.headers.get('location');
  if (!location || !location.startsWith(INTERNAL_ORIGIN)) return res;
  const rest = location.slice(INTERNAL_ORIGIN.length);
  if (rest !== '' && !/^[/?#]/.test(rest)) return res; // e.g. http://cms.example.com: not ours
  const out = new Response(res.body, res);
  out.headers.set('location', `${publicOrigin}${rest || '/'}`);
  return out;
}
