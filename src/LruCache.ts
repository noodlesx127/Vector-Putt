/**
 * A minimal Least-Recently-Used (LRU) cache backed by a `Map`.
 *
 * Insertion order in a JS `Map` is stable, so the first key is always the
 * least-recently-used entry.  Accessing or setting a key moves it to the end
 * (most-recently-used), and when the cache exceeds `max` entries the first key
 * is evicted.
 *
 * This is used by the game's level cache (G4-11) to bound memory growth when
 * a player browses many levels.
 */
export class LruCache<K, V> {
  private readonly _map = new Map<K, V>();
  private readonly _max: number;

  constructor(max: number) {
    if (max < 1) throw new Error('LruCache: max must be >= 1');
    this._max = max;
  }

  has(key: K): boolean {
    return this._map.has(key);
  }

  get(key: K): V | undefined {
    if (!this._map.has(key)) return undefined;
    // Re-insert to mark as most-recently-used.
    const val = this._map.get(key) as V;
    this._map.delete(key);
    this._map.set(key, val);
    return val;
  }

  set(key: K, val: V): void {
    if (this._map.has(key)) this._map.delete(key);
    this._map.set(key, val);
    if (this._map.size > this._max) {
      // Evict the least-recently-used (first inserted) entry.
      const oldest = this._map.keys().next().value as K;
      this._map.delete(oldest);
    }
  }

  get size(): number {
    return this._map.size;
  }
}
