/** The parts of an expo-audio player that stop and free it. */
export interface RetirablePlayer {
  pause(): void;
  remove(): void;
  release?(): void;
}

/**
 * Stops a player for good. In expo-audio `remove()` only takes the player off the module's list: the native player
 * keeps playing (a looping score forever, and no longer paused in the background) until its JavaScript object is
 * garbage collected. So it is paused first and its native object released at once.
 */
export function retirePlayer(player: RetirablePlayer): void {
  for (const step of [() => player.pause(), () => player.remove(), () => player.release?.()]) {
    try {
      step();
    } catch {
      // a player that is already gone needs nothing more
    }
  }
}

/**
 * A bounded pool of sound-effect players. Up to `cap` players stay loaded; using one marks it most recent, and
 * creating one past the cap disposes the least recently used player that is not pinned. Pinned cues (the ones a
 * match needs with no delay) are never evicted, only released by `clear()`. `releaseUnpinned()` frees everything
 * else, for example when the app goes to the background.
 */
export class LruPool<K, V> {
  private readonly items = new Map<K, V>();

  constructor(
    private readonly cap: number,
    private readonly pinned: ReadonlySet<K>,
    private readonly create: (key: K) => V,
    private readonly dispose: (value: V) => void,
  ) {}

  get size(): number {
    return this.items.size;
  }

  /** The loaded player without changing its recency. */
  peek(key: K): V | undefined {
    return this.items.get(key);
  }

  get(key: K): V {
    const hit = this.items.get(key);
    if (hit !== undefined) {
      this.items.delete(key);
      this.items.set(key, hit);
      return hit;
    }
    const value = this.create(key);
    this.items.set(key, value);
    this.evict(key);
    return value;
  }

  releaseUnpinned(): void {
    for (const [key, value] of [...this.items]) {
      if (this.pinned.has(key)) continue;
      this.items.delete(key);
      this.safeDispose(value);
    }
  }

  clear(): void {
    const values = [...this.items.values()];
    this.items.clear();
    for (const value of values) this.safeDispose(value);
  }

  private evict(keep: K): void {
    if (this.items.size <= this.cap) return;
    for (const [key, value] of this.items) {
      if (this.items.size <= this.cap) return;
      if (key === keep || this.pinned.has(key)) continue;
      this.items.delete(key);
      this.safeDispose(value);
    }
  }

  private safeDispose(value: V): void {
    try {
      this.dispose(value);
    } catch {
      // a player that fails to release is already unusable
    }
  }
}
