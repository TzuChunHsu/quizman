import { afterEach, describe, expect, it, vi } from 'vitest';
import { MatchSocket } from './ws';
import { WS_KEEPALIVE } from '../../../../packages/shared/src/contracts/ws-keepalive';

vi.mock('expo-crypto', () => ({
  getRandomBytes: () => new Uint8Array([255]),
  randomUUID: () => 'test-uuid',
}));
vi.mock('./api', () => ({
  ApiError: class ApiError extends Error {},
  serverClock: { sample: vi.fn() },
}));

class TestSocket {
  static OPEN = 1;
  static instances: TestSocket[] = [];
  readyState = 0;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  send = vi.fn();

  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    TestSocket.instances.push(this);
  }

  open() {
    this.readyState = TestSocket.OPEN;
    this.onopen?.();
  }

  close(code = 1000) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

afterEach(() => {
  TestSocket.instances = [];
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('MatchSocket reconnect feedback', () => {
  it('reports a broken connection immediately while renewing, then resumes the last acknowledged sequence', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', TestSocket);
    const statuses: string[] = [];
    let renewTicket!: (ticket: string) => void;
    const renew = vi.fn(() => new Promise<string>((resolve) => (renewTicket = resolve)));
    const client = new MatchSocket('wss://room.example', 'initial-ticket', vi.fn(), (s) => statuses.push(s), renew);
    client.connect();
    const first = TestSocket.instances[0]!;
    first.open();
    first.onmessage?.({ data: JSON.stringify({ type: 'SNAPSHOT', seq: 7, payload: {} }) });
    first.close(1006);

    expect(statuses).toEqual(['connecting', 'open', 'reconnecting']);
    expect(renew).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(renew).toHaveBeenCalledTimes(1);
    expect(TestSocket.instances).toHaveLength(1);
    expect(statuses.at(-1)).toBe('reconnecting');

    renewTicket('fresh-ticket');
    await vi.advanceTimersByTimeAsync(0);
    const second = TestSocket.instances[1]!;
    expect(second.protocols).toContain('t.fresh-ticket');
    second.open();
    expect(statuses).toEqual(['connecting', 'open', 'reconnecting', 'open']);
    expect(JSON.parse(second.send.mock.calls[0]![0])).toMatchObject({ type: 'RESUME', payload: { lastSeq: 7 } });
    client.close();
  });

  it('reports a final server close without offering reconnect or renewing a ticket', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', TestSocket);
    const statuses: string[] = [];
    const renew = vi.fn();
    const client = new MatchSocket('wss://room.example', 'initial-ticket', vi.fn(), (s) => statuses.push(s), renew);
    client.connect();
    TestSocket.instances[0]!.open();
    TestSocket.instances[0]!.close(4003);

    expect(statuses).toEqual(['connecting', 'open', 'closed']);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(renew).not.toHaveBeenCalled();
  });

  it('drops a silent socket and reconnects instead of looking open forever', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', TestSocket);
    const statuses: string[] = [];
    const renew = vi.fn(async () => 'fresh-ticket');
    const client = new MatchSocket('wss://room.example', 'initial-ticket', vi.fn(), (s) => statuses.push(s), renew);
    client.connect();
    const first = TestSocket.instances[0]!;
    first.open();
    // a reply within the window keeps the socket
    await vi.advanceTimersByTimeAsync(MatchSocket.PING_MS);
    first.onmessage?.({ data: JSON.stringify({ type: 'PONG', serverTime: 0, payload: { clientTime: 0 } }) });
    await vi.advanceTimersByTimeAsync(MatchSocket.PING_MS * 2);
    expect(statuses).toEqual(['connecting', 'open']);
    // then silence for STALE_MS
    await vi.advanceTimersByTimeAsync(MatchSocket.STALE_MS);
    expect(statuses.at(-1)).toBe('reconnecting');
    expect(first.readyState).toBe(3);
    await vi.advanceTimersByTimeAsync(1000);
    expect(renew).toHaveBeenCalledTimes(1);
    expect(TestSocket.instances).toHaveLength(2);
    client.close();
  });

  it('keeps a room alive without waking it, and measures the clock once a minute', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', TestSocket);
    const onMessage = vi.fn();
    const client = new MatchSocket('wss://room.example', 't', onMessage, vi.fn(), undefined, true);
    client.connect();
    const ws = TestSocket.instances[0]!;
    ws.open();
    ws.send.mockClear();
    const frames: string[] = [];
    for (let i = 0; i < 8; i++) {
      await vi.advanceTimersByTimeAsync(MatchSocket.PING_MS);
      frames.push(ws.send.mock.lastCall![0]);
      // the platform's own answer: it proves the line is open and is nothing for the page
      ws.onmessage?.({ data: WS_KEEPALIVE.answer });
    }
    expect(frames.map((f) => (f === WS_KEEPALIVE.ask ? 'quiet' : JSON.parse(f).type))).toEqual([
      'PING',
      'quiet',
      'quiet',
      'quiet',
      'PING',
      'quiet',
      'quiet',
      'quiet',
    ]);
    expect(onMessage).not.toHaveBeenCalled();
    expect(ws.readyState).toBe(1);
    client.close();
  });

  it('ignores callbacks from a replaced socket and cancels the pending reconnect on close', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', TestSocket);
    const onMessage = vi.fn();
    const statuses: string[] = [];
    const renew = vi.fn(async () => 'fresh-ticket');
    const client = new MatchSocket('wss://room.example', 'initial-ticket', onMessage, (s) => statuses.push(s), renew);
    client.connect();
    const first = TestSocket.instances[0]!;
    first.open();
    first.close(1006);
    await vi.advanceTimersByTimeAsync(1000);
    const second = TestSocket.instances[1]!;
    second.open();
    // a late frame and a late close from the old socket change nothing
    first.onmessage?.({ data: JSON.stringify({ type: 'SNAPSHOT', seq: 9, payload: {} }) });
    first.onclose?.({ code: 1006 });
    expect(onMessage).not.toHaveBeenCalled();
    expect(statuses.at(-1)).toBe('open');

    second.close(1006);
    expect(statuses.at(-1)).toBe('reconnecting');
    client.close();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(renew).toHaveBeenCalledTimes(1);
    expect(TestSocket.instances).toHaveLength(2);
  });

  it('reconnects at once when the app returns to the foreground', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', TestSocket);
    const renew = vi.fn(async () => 'fresh-ticket');
    const client = new MatchSocket('wss://room.example', 'initial-ticket', vi.fn(), vi.fn(), renew);
    client.connect();
    TestSocket.instances[0]!.open();
    TestSocket.instances[0]!.close(1006);
    client.wake();
    client.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(renew).toHaveBeenCalledTimes(1);
    expect(TestSocket.instances).toHaveLength(2);
    // the cancelled backoff timer does not open a third socket
    await vi.advanceTimersByTimeAsync(20_000);
    expect(TestSocket.instances).toHaveLength(2);
    client.close();
  });
});

it('never reports a submission id when offline or when send fails', () => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', TestSocket);
  const status = vi.fn();
  const client = new MatchSocket('wss://room.example', 'ticket', vi.fn(), status);
  expect(client.send('ANSWER', {})).toBeNull();
  client.connect();
  const socket = TestSocket.instances[0]!;
  socket.open();
  socket.send.mockImplementationOnce(() => {
    throw Error('closed');
  });
  expect(client.send('ANSWER', {})).toBeNull();
  expect(status).toHaveBeenLastCalledWith('reconnecting');
  client.close();
});
