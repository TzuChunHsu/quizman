import type { ContainerLike } from '../src/startup';

export const ALREADY_RUNNING = 'start() cannot be called on a container that is already running.';
/** workerd's own message for an https URL on a container port (string from the workerd binary). */
export const HTTPS_REFUSED =
  'Connecting to a container using HTTPS is not currently supported; use HTTP instead. TLS is unnecessary anyway, as the connection is already secure by default.';

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * A stand-in for `ctx.container` that behaves like the Cloudflare reference: start() sets `running` at once and throws
 * when it is already set, monitor() settles when the container stops, and the port refuses connections until Directus
 * has booted (`bootMs` after start on the given clock).
 */
export class FakeContainer implements ContainerLike {
  running = false;
  startCalls = 0;
  envs: Record<string, string>[] = [];
  entrypoints: (string[] | undefined)[] = [];
  /** What the boot supervisor serves on port 8056 (container/boot.cjs); null means nothing listens there yet. */
  report: unknown = null;
  timeouts: number[] = [];
  pings = 0;
  forwarded: string[] = [];
  /** Every request forwarded to Directus, as the container received it. */
  requests: Request[] = [];
  /** Answers a forwarded request instead of the default echo. */
  answer: ((req: Request) => Response | Promise<Response>) | null = null;
  /** What /server/ping answers with; Directus says "pong". */
  pingBody = 'pong';
  /** Thrown by the next start() instead of starting. */
  throwOnStart: Error | null = null;
  private readyAt = Infinity;
  private settle: { resolve: () => void; reject: (e: unknown) => void } | null = null;
  private stopped: Promise<void> = Promise.resolve();

  constructor(
    private readonly now: () => number,
    public bootMs = 0,
  ) {}

  start(options?: { enableInternet?: boolean; env?: Record<string, string>; entrypoint?: string[] }): void {
    if (this.running) throw new Error(ALREADY_RUNNING);
    if (this.throwOnStart) {
      const e = this.throwOnStart;
      this.throwOnStart = null;
      throw e;
    }
    this.startCalls += 1;
    this.envs.push(options?.env ?? {});
    this.entrypoints.push(options?.entrypoint);
    this.running = true;
    this.readyAt = this.now() + this.bootMs;
    this.stopped = new Promise<void>((resolve, reject) => {
      this.settle = { resolve, reject };
    });
  }

  /** The container stops: cleanly (sleep after the idle timeout) or with an error (crash, failed boot). */
  stop(error?: unknown): void {
    this.running = false;
    this.readyAt = Infinity;
    const s = this.settle;
    this.settle = null;
    if (!s) return;
    if (error === undefined) s.resolve();
    else s.reject(error);
  }

  /** Pretend a container is already running (left over from an earlier Durable Object instance). */
  alreadyRunning(): void {
    this.start();
    this.startCalls = 0;
    this.envs = [];
    this.entrypoints = [];
  }

  destroyCalls = 0;

  /** Like ctx.container.destroy(): stops the container, and monitor() rejects with the reason. */
  async destroy(error?: unknown): Promise<void> {
    this.destroyCalls += 1;
    this.stop(error ?? new Error('destroyed'));
  }

  /** Directus never listens (stuck before the HTTP server, like the R2 or licence hang). */
  hang(): void {
    this.readyAt = Infinity;
  }

  monitor(): Promise<void> {
    return this.stopped;
  }

  async setInactivityTimeout(ms: number): Promise<void> {
    this.timeouts.push(ms);
  }

  getTcpPort(port: number) {
    if (port === 8056)
      return {
        fetch: async (): Promise<Response> => {
          await tick();
          if (!this.running || this.report === null) throw new TypeError('Network connection lost.');
          return Response.json(this.report);
        },
      };
    if (port !== 8055) throw new Error(`unexpected port ${port}`);
    return {
      fetch: async (input: string | Request): Promise<Response> => {
        const url = typeof input === 'string' ? input : input.url;
        // what workerd does (2026-12-12 report): a container port speaks plain HTTP only
        if (new URL(url).protocol === 'https:') throw new Error(HTTPS_REFUSED);
        await tick();
        if (!this.running || this.now() < this.readyAt) throw new TypeError('Network connection lost.');
        if (typeof input !== 'string') this.requests.push(input);
        if (url === 'http://cms/server/ping') {
          this.pings += 1;
          return new Response(this.pingBody);
        }
        this.forwarded.push(new URL(url).pathname);
        if (this.answer) return this.answer(typeof input === 'string' ? new Request(input) : input);
        return new Response(`directus ${new URL(url).pathname}`);
      },
    };
  }
}
