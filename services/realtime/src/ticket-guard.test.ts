import { describe, expect, it } from 'vitest';
import { doTicketStore, MessageMeter, SOCKET_MESSAGES, TicketGuard } from './ticket-guard';

class MemoryStorage {
  private readonly values = new Map<string, unknown>();
  private transactionQueue: Promise<unknown> = Promise.resolve();

  async get<T>(key: string): Promise<T | undefined> {
    return this.values.get(key) as T | undefined;
  }

  async put(key: string, value: unknown): Promise<void> {
    this.values.set(key, value);
  }

  async delete(keys: string[]): Promise<number> {
    if (keys.length > 128) throw new RangeError('Durable Object Storage permits at most 128 keys per delete');
    return keys.filter((key) => this.values.delete(key)).length;
  }

  async list<T>({ prefix, startAfter = '', limit }: { prefix: string; startAfter?: string; limit: number }) {
    const keys = [...this.values.keys()].filter((key) => key.startsWith(prefix) && key > startAfter).sort();
    return new Map(keys.slice(0, limit).map((key) => [key, this.values.get(key) as T]));
  }

  async transaction<T>(run: (txn: Pick<MemoryStorage, 'get' | 'put'>) => Promise<T>) {
    const result = this.transactionQueue.then(() => run(this));
    this.transactionQueue = result.catch(() => undefined);
    return result;
  }

  guard(perMinute?: number): TicketGuard {
    return new TicketGuard(doTicketStore(this as unknown as DurableObjectStorage), perMinute);
  }
}

const jti = '1234567890abcdef1234567890abcdef';

describe('Durable Object ticket guard', () => {
  it('commits at most one claim while consumers overlap', async () => {
    const storage = new MemoryStorage();
    const first = storage.guard();
    const second = storage.guard();
    expect(await Promise.all([first.consume(jti, 100, 0), second.consume(jti, 100, 0)])).toEqual([true, false]);
  });

  it('recognizes consumed tickets after the in-memory guard is recreated', async () => {
    const storage = new MemoryStorage();
    expect(await storage.guard().consume(jti, 100, 0)).toBe(true);
    expect(await storage.guard().consume(jti, 100, 20)).toBe(false);
  });

  it('does not consume expired tickets', async () => {
    const guard = new MemoryStorage().guard();
    expect(await guard.consume(jti, 100, 101)).toBe(false);
  });

  it('prunes across storage pages and preserves claims through their expiry tick', async () => {
    const storage = new MemoryStorage();
    for (let n = 0; n < 1_001; n++) await storage.put(`jti:${n.toString(16).padStart(32, '0')}`, 99);
    await storage.put(`jti:${jti}`, 100);
    await storage.put('queue', { existing: true });
    const guard = storage.guard();
    expect(await guard.prune(100)).toBe(1_001);
    expect(await guard.consume(jti, 100, 100)).toBe(false);
    expect(await guard.prune(101)).toBe(1);
    expect(await storage.get('queue')).toEqual({ existing: true });
  });

  it('limits attempts per player over a sliding minute', () => {
    const guard = new MemoryStorage().guard(2);
    expect(guard.allowAttempt('first', 0)).toBe(true);
    expect(guard.allowAttempt('first', 1)).toBe(true);
    expect(guard.allowAttempt('first', 59_999)).toBe(false);
    expect(guard.allowAttempt('second', 59_999)).toBe(true);
    expect(guard.allowAttempt('first', 60_000)).toBe(true);
    expect(guard.allowAttempt('first', 60_000)).toBe(false);
  });
});

describe('MessageMeter', () => {
  it('cuts off a socket that floods, and only that one, until its window ends', () => {
    const meter = new MessageMeter();
    const [flood, player] = [{}, {}];
    for (let i = 0; i < SOCKET_MESSAGES.limit; i++) expect(meter.allow(flood, 1_000)).toBe(true);
    expect(meter.allow(flood, 1_001)).toBe(false);
    expect(meter.allow(player, 1_001)).toBe(true);
    expect(meter.allow(flood, 1_000 + SOCKET_MESSAGES.windowMs)).toBe(true);
  });
});
