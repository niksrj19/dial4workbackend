import { Injectable } from '@nestjs/common';

interface Entry {
  value: unknown;
  expiresAt: number;
}

/**
 * Small read cache for data that is read far more often than it changes (location pickers,
 * the admin dashboard). Lives in the API process: correct while one API container runs.
 *
 * To share it between several API containers, replace this class with a Redis-backed one that
 * keeps the same four methods — callers do not change.
 */
@Injectable()
export class CacheService {
  private readonly entries = new Map<string, Entry>();
  /** Requests for the same key that arrive while it is loading share one database call. */
  private readonly loading = new Map<string, Promise<unknown>>();
  /** Loads that were running when their key was cleared: their (old) result is not stored. */
  private readonly stale = new WeakSet<Promise<unknown>>();

  get<T>(key: string): T | undefined {
    const e = this.entries.get(key);
    if (!e) return undefined;
    if (e.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return e.value as T;
  }

  set(key: string, value: unknown, ttlMs: number) {
    this.entries.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  /** Cached value, or load it once (concurrent callers wait for the same load). */
  async wrap<T>(key: string, ttlMs: number, load: () => Promise<T>, opts: { fresh?: boolean } = {}): Promise<T> {
    if (!opts.fresh) {
      const hit = this.get<T>(key);
      if (hit !== undefined) return hit;
      const pending = this.loading.get(key);
      if (pending) return pending as Promise<T>;
    }
    const p: Promise<T> = load()
      .then((value) => {
        if (!this.stale.has(p)) this.set(key, value, ttlMs);
        return value;
      })
      .finally(() => {
        if (this.loading.get(key) === p) this.loading.delete(key);
      });
    this.loading.set(key, p);
    return p;
  }

  /** Drop every key starting with the prefix ("locations:"). */
  clear(prefix: string) {
    for (const key of this.entries.keys()) if (key.startsWith(prefix)) this.entries.delete(key);
    for (const [key, p] of this.loading) {
      if (!key.startsWith(prefix)) continue;
      this.stale.add(p);
      this.loading.delete(key);
    }
  }
}
