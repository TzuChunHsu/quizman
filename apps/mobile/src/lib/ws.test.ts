import { afterEach, describe, expect, it, vi } from 'vitest';
import { MatchSocket } from './ws';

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
});
