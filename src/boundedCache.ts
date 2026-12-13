interface CacheEntry<T> {
  expiresAt: number;
  promise: Promise<T>;
}

export class BoundedTtlCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private cleanupTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly maxEntries: number,
    private readonly now: () => number = Date.now,
  ) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new Error("maxEntries must be a positive integer");
    }
  }

  get size(): number {
    this.pruneExpired();
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
    if (this.cleanupTimer) {
      clearTimeout(this.cleanupTimer);
      this.cleanupTimer = undefined;
    }
  }

  getOrCreate(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    this.pruneExpired();
    const existing = this.entries.get(key);
    if (existing) {
      this.entries.delete(key);
      this.entries.set(key, existing);
      return existing.promise;
    }

    // A slow CLI request can outlive the TTL. Share it until the result is available.
    const promise = load().then(value => {
      const current = this.entries.get(key);
      if (current?.promise === promise) {
        current.expiresAt = this.now() + ttlMs;
        this.scheduleCleanup();
      }
      return value;
    }, error => {
      if (this.entries.get(key)?.promise === promise) {
        this.entries.delete(key);
      }
      throw error;
    });
    this.entries.set(key, { expiresAt: Number.POSITIVE_INFINITY, promise });
    this.evictOverflow();
    return promise;
  }

  private pruneExpired(now = this.now()): void {
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.entries.delete(key);
      }
    }
  }

  private evictOverflow(): void {
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value as string | undefined;
      if (oldestKey === undefined) {
        break;
      }
      this.entries.delete(oldestKey);
    }
  }

  private scheduleCleanup(): void {
    if (this.cleanupTimer) {
      clearTimeout(this.cleanupTimer);
      this.cleanupTimer = undefined;
    }
    if (this.entries.size === 0) {
      return;
    }

    let nextExpiry = Number.POSITIVE_INFINITY;
    for (const entry of this.entries.values()) {
      nextExpiry = Math.min(nextExpiry, entry.expiresAt);
    }
    if (!Number.isFinite(nextExpiry)) { return; }
    const delay = Math.max(nextExpiry - this.now(), 1);
    this.cleanupTimer = setTimeout(() => {
      this.cleanupTimer = undefined;
      this.pruneExpired();
      this.scheduleCleanup();
    }, delay);
    this.cleanupTimer.unref();
  }
}
