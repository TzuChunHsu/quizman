/**
 * Network checks the Worker runs beside each container start, so the logs show which dependency is out of reach
 * before Directus itself reports it (or hangs on it). They run from the Worker, not from inside the container, so a
 * pass here is a strong hint, not proof, that the container gets through too. They only log: a failed check never
 * blocks a start, and nothing here logs a password, a key or a certificate.
 */
import { safeError } from './startup';

export interface SocketLike {
  readonly opened: Promise<unknown>;
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
  close(): Promise<void>;
}
export type Connect = (address: { hostname: string; port: number }) => SocketLike;

export const CHECK_TIMEOUT_MS = 5_000;

/** Postgres SSLRequest (protocol code 80877103): the server answers one byte, S when it accepts TLS. */
const SSL_REQUEST = new Uint8Array([0, 0, 0, 8, 4, 210, 22, 47]);

function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what}: no answer within ${ms} ms`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/**
 * DNS, TCP and the Postgres TLS offer of the CMS database (the Supabase session pooler). It stops before TLS and
 * authentication, so it never sends the user or password; those are reported by Directus in the container log.
 */
export async function checkDatabase(
  hostname: string,
  port: number,
  connect: Connect,
  timeoutMs = CHECK_TIMEOUT_MS,
): Promise<Record<string, unknown>> {
  const begun = Date.now();
  const line: Record<string, unknown> = { event: 'cms_preflight_database', host: hostname, port, tcp: 'failed' };
  let socket: SocketLike | null = null;
  try {
    socket = connect({ hostname, port });
    await within(socket.opened, timeoutMs, 'TCP connect');
    line.tcp = 'ok';
    line.tcpMs = Date.now() - begun;
    const writer = socket.writable.getWriter();
    await writer.write(SSL_REQUEST);
    writer.releaseLock();
    const reader = socket.readable.getReader();
    const { value } = await within(reader.read(), timeoutMs, 'SSLRequest');
    reader.releaseLock();
    const answer = value?.[0];
    line.tls = answer === 0x53 ? 'offered' : answer === 0x4e ? 'refused by the server' : 'unexpected answer';
  } catch (e) {
    line.error = safeError(e);
  } finally {
    line.ms = Date.now() - begun;
    await socket?.close().catch(() => undefined);
  }
  return line;
}

/** Whether an HTTPS endpoint the container needs answers at all; any HTTP status counts as reachable. */
export async function checkHttp(
  target: string,
  url: string,
  fetcher: typeof fetch,
  timeoutMs = CHECK_TIMEOUT_MS,
): Promise<Record<string, unknown>> {
  const begun = Date.now();
  const line: Record<string, unknown> = { event: 'cms_preflight_http', target };
  try {
    const r = await fetcher(url, { method: 'HEAD', signal: AbortSignal.timeout(timeoutMs) });
    await r.body?.cancel();
    line.status = r.status;
  } catch (e) {
    line.error = safeError(e);
  }
  line.ms = Date.now() - begun;
  return line;
}
