/**
 * Local measuring proxy between the API (or the test harness) and PostgreSQL. It reads the PostgreSQL wire protocol
 * from the client side and counts:
 *  - roundTrips: Sync ('S') + simple Query ('Q') messages, i.e. how many times the client waited for the server;
 *  - statements: Execute ('E') + simple Query messages;
 *  - bytesFromServer: every byte the database sent back (a stand-in for database egress);
 *  - bytesToServer: every byte the client sent.
 * Optional `rttMs` delays every server reply by that much, to model the network round trip between a Worker and the
 * database. LOCAL MEASUREMENT TOOL ONLY: it never runs in a Worker and never touches a hosted database.
 */
import net from 'node:net';

export interface WireCounters {
  roundTrips: number;
  statements: number;
  bytesFromServer: number;
  bytesToServer: number;
  connections: number;
  /** first 160 characters of each statement, only while `capture` is on */
  log: string[];
}

export interface WireProxy {
  port: number;
  counters: WireCounters;
  reset(): void;
  capture(on: boolean): void;
  snapshot(): WireCounters;
  close(): Promise<void>;
}

const SSL_REQUEST = 80877103;
const GSS_REQUEST = 80877104;
const CANCEL_REQUEST = 80877102;

export async function startWireProxy(opts: {
  targetHost: string;
  targetPort: number;
  listenPort?: number;
  rttMs?: number;
}): Promise<WireProxy> {
  const counters: WireCounters = {
    roundTrips: 0,
    statements: 0,
    bytesFromServer: 0,
    bytesToServer: 0,
    connections: 0,
    log: [],
  };
  let capturing = false;
  const sockets = new Set<net.Socket>();
  const server = net.createServer((client) => {
    counters.connections++;
    const upstream = net.connect(opts.targetPort, opts.targetHost);
    sockets.add(client);
    sockets.add(upstream);
    let startup = true;
    let buf = Buffer.alloc(0);
    client.on('data', (chunk: Buffer) => {
      counters.bytesToServer += chunk.length;
      buf = Buffer.concat([buf, chunk]);
      // parse whole messages only; a partial one waits for the next chunk
      for (;;) {
        if (startup) {
          if (buf.length < 8) break;
          const len = buf.readInt32BE(0);
          if (buf.length < len) break;
          const code = buf.readInt32BE(4);
          buf = buf.subarray(len);
          if (code !== SSL_REQUEST && code !== GSS_REQUEST && code !== CANCEL_REQUEST) startup = false;
          continue;
        }
        if (buf.length < 5) break;
        const type = String.fromCharCode(buf[0]!);
        const len = buf.readInt32BE(1);
        if (buf.length < len + 1) break;
        if (type === 'S' || type === 'Q') counters.roundTrips++;
        if (type === 'E' || type === 'Q') counters.statements++;
        if (capturing && (type === 'P' || type === 'Q')) {
          const body = buf.subarray(5, len + 1).toString('utf8');
          const text = type === 'P' ? body.slice(body.indexOf('\0') + 1) : body;
          counters.log.push(text.replace(/\s+/g, ' ').slice(0, 160));
        }
        buf = buf.subarray(len + 1);
      }
      upstream.write(chunk);
    });
    upstream.on('data', (chunk: Buffer) => {
      counters.bytesFromServer += chunk.length;
      if (opts.rttMs) setTimeout(() => client.write(chunk), opts.rttMs);
      else client.write(chunk);
    });
    const end = () => {
      client.destroy();
      upstream.destroy();
      sockets.delete(client);
      sockets.delete(upstream);
    };
    client.on('close', end);
    upstream.on('close', end);
    client.on('error', end);
    upstream.on('error', end);
  });
  await new Promise<void>((resolve) => server.listen(opts.listenPort ?? 0, '127.0.0.1', resolve));
  const port = (server.address() as net.AddressInfo).port;
  return {
    port,
    counters,
    reset() {
      counters.roundTrips = 0;
      counters.statements = 0;
      counters.bytesFromServer = 0;
      counters.bytesToServer = 0;
      counters.log = [];
    },
    capture(on: boolean) {
      capturing = on;
    },
    snapshot() {
      return { ...counters, log: [...counters.log] };
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}
