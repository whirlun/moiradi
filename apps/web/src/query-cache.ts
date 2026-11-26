export interface CacheEntry<T> {
  readonly data: T;
  readonly updatedAt: number;
  readonly staleAt: number;
}

export interface QueryCacheOptions {
  readonly defaultStaleTimeMs?: number;
  readonly maxEntries?: number;
  readonly clock?: () => number;
}

export type CacheListener = () => void;

/**
 * Lightweight, bounded-memory SWR query cache for `@moiradi/web`.
 * Supports in-flight request deduplication, prefix invalidation, and optimistic updates with rollback.
 */
export class QueryCache {
  private readonly entries = new Map<string, CacheEntry<unknown>>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly listeners = new Map<string, Set<CacheListener>>();
  private readonly defaultStaleTimeMs: number;
  private readonly maxEntries: number;
  private readonly clock: () => number;

  constructor(options: QueryCacheOptions = {}) {
    this.defaultStaleTimeMs = options.defaultStaleTimeMs ?? 30_000;
    this.maxEntries = Math.max(1, options.maxEntries ?? 200);
    this.clock = options.clock ?? (() => Date.now());
  }

  size(): number {
    return this.entries.size;
  }

  inflightCount(): number {
    return this.inflight.size;
  }

  get<T>(key: string): CacheEntry<T> | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    // Refresh LRU order on read
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry as CacheEntry<T>;
  }

  isFresh(key: string): boolean {
    const entry = this.entries.get(key);
    return entry !== undefined && entry.staleAt > this.clock();
  }

  set<T>(key: string, data: T, staleTimeMs = this.defaultStaleTimeMs): void {
    const now = this.clock();
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, {
      data,
      updatedAt: now,
      staleAt: now + Math.max(0, staleTimeMs),
    });
    this.evictIfNeeded();
    this.notify(key);
  }

  /**
   * Deduplicates concurrent fetches for the same key. If fresh cached data exists
   * and `force` is false, resolves immediately from cache.
   */
  async fetch<T>(
    key: string,
    fetcher: () => Promise<T>,
    options?: { readonly staleTimeMs?: number; readonly force?: boolean },
  ): Promise<T> {
    if (!options?.force && this.isFresh(key)) {
      const cached = this.get<T>(key);
      if (cached !== undefined) {
        return cached.data;
      }
    }

    const existing = this.inflight.get(key);
    if (existing) {
      return existing as Promise<T>;
    }

    const promise: Promise<T> = Promise.resolve()
      .then(() => fetcher())
      .then((data) => {
        this.set(key, data, options?.staleTimeMs ?? this.defaultStaleTimeMs);
        return data;
      })
      .finally(() => {
        if (this.inflight.get(key) === promise) {
          this.inflight.delete(key);
        }
      });

    this.inflight.set(key, promise);
    return promise;
  }

  /**
   * Applies an optimistic update to a cached entry and returns a rollback function.
   */
  setOptimistic<T>(key: string, updater: (prev: T) => T): () => void {
    const previous = this.entries.get(key);
    if (!previous) {
      return () => {};
    }
    const nextData = updater(previous.data as T);
    this.entries.set(key, {
      ...previous,
      data: nextData,
      updatedAt: this.clock(),
    });
    this.notify(key);

    return () => {
      if (this.entries.has(key)) {
        this.entries.set(key, previous);
        this.notify(key);
      }
    };
  }

  invalidate(key: string): void {
    const entry = this.entries.get(key);
    if (entry) {
      this.entries.set(key, { ...entry, staleAt: 0 });
      this.notify(key);
    }
  }

  invalidatePrefix(prefix: string): number {
    let count = 0;
    for (const [key, entry] of this.entries.entries()) {
      if (key.startsWith(prefix)) {
        this.entries.set(key, { ...entry, staleAt: 0 });
        this.notify(key);
        count += 1;
      }
    }
    return count;
  }

  clear(): void {
    const keys = [...this.entries.keys()];
    this.entries.clear();
    for (const key of keys) {
      this.notify(key);
    }
  }

  subscribe(key: string, listener: CacheListener): () => void {
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.listeners.delete(key);
      }
    };
  }

  private evictIfNeeded(): void {
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }

  private notify(key: string): void {
    const set = this.listeners.get(key);
    if (!set) return;
    for (const listener of set) {
      listener();
    }
  }
}
