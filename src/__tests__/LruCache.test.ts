import { describe, it, expect } from 'vitest';
import { LruCache } from '../LruCache';

describe('LruCache', () => {
  it('stores and retrieves values', () => {
    const cache = new LruCache<string, number>(5);
    cache.set('a', 1);
    expect(cache.get('a')).toBe(1);
  });

  it('reports has() correctly', () => {
    const cache = new LruCache<string, number>(5);
    cache.set('x', 42);
    expect(cache.has('x')).toBe(true);
    expect(cache.has('y')).toBe(false);
  });

  it('returns undefined for missing keys', () => {
    const cache = new LruCache<string, number>(5);
    expect(cache.get('missing')).toBeUndefined();
  });

  it('evicts the oldest entry when capacity is exceeded (G4-11)', () => {
    const cache = new LruCache<string, number>(20);
    for (let i = 0; i < 21; i++) {
      cache.set(`level${i}`, i);
    }
    // After inserting 21 entries into a cap-20 cache, the oldest (level0) must be gone.
    expect(cache.size).toBe(20);
    expect(cache.has('level0')).toBe(false);
    // The most recently inserted entry must still be present.
    expect(cache.has('level20')).toBe(true);
  });

  it('promotes accessed entries to most-recently-used', () => {
    const cache = new LruCache<string, number>(3);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    // Access 'a' — this should move it to the MRU end so 'b' is now the LRU.
    cache.get('a');
    // Insert a 4th entry — 'b' (now LRU) should be evicted, not 'a'.
    cache.set('d', 4);
    expect(cache.has('b')).toBe(false);
    expect(cache.has('a')).toBe(true);
    expect(cache.has('c')).toBe(true);
    expect(cache.has('d')).toBe(true);
  });

  it('updating an existing key does not grow the cache', () => {
    const cache = new LruCache<string, number>(3);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    cache.set('a', 99); // update, not insert
    expect(cache.size).toBe(3);
    expect(cache.get('a')).toBe(99);
  });

  it('throws when max < 1', () => {
    expect(() => new LruCache(0)).toThrow();
  });
});
