/**
 * Request-agnostic LRU for resolved, immutable values. The byte weights are conservative
 * estimates of retained JavaScript data, independent of PostgreSQL wire bytes.
 */
export class WeightedCache<T> {
  private readonly entries = new Map<string, { value: T; rows: number; bytes: number }>();
  private rows = 0;
  private bytes = 0;

  constructor(
    private readonly maxRows: number,
    private readonly byteLimit: number,
  ) {}

  has(key: string): boolean {
    return this.entries.has(key);
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, rows: number, bytes: number): void {
    if (rows > this.maxRows || bytes > this.byteLimit) return;
    this.remove(key);
    this.entries.set(key, { value, rows, bytes });
    this.rows += rows;
    this.bytes += bytes;
    while (this.rows > this.maxRows || this.bytes > this.byteLimit) this.remove(this.entries.keys().next().value!);
  }

  clear(): void {
    this.entries.clear();
    this.rows = 0;
    this.bytes = 0;
  }

  private remove(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.rows -= entry.rows;
    this.bytes -= entry.bytes;
  }
}
