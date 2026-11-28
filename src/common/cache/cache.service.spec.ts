import { CacheService } from './cache.service';

describe('CacheService', () => {
  const deferred = <T>() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  };

  it('loads once, then serves from memory until the time runs out', async () => {
    jest.useFakeTimers();
    const cache = new CacheService();
    const load = jest.fn().mockResolvedValue(['Ajmer']);
    expect(await cache.wrap('locations:cities:1', 1000, load)).toEqual(['Ajmer']);
    expect(await cache.wrap('locations:cities:1', 1000, load)).toEqual(['Ajmer']);
    expect(load).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1001);
    await cache.wrap('locations:cities:1', 1000, load);
    expect(load).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });

  it('requests arriving during a load share that one load', async () => {
    const cache = new CacheService();
    const d = deferred<number>();
    const load = jest.fn(() => d.promise);
    const a = cache.wrap('k', 1000, load);
    const b = cache.wrap('k', 1000, load);
    d.resolve(7);
    expect(await Promise.all([a, b])).toEqual([7, 7]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('clear(prefix) drops only matching keys, and a load running during the clear is not stored', async () => {
    const cache = new CacheService();
    await cache.wrap('locations:states:all', 1000, async () => 'old states');
    await cache.wrap('catalog:categories', 1000, async () => 'cats');

    const d = deferred<string>();
    const running = cache.wrap('locations:cities:1', 1000, () => d.promise);
    cache.clear('locations:');
    d.resolve('cities loaded before the change');
    await running;

    expect(cache.get('locations:states:all')).toBeUndefined();
    expect(cache.get('locations:cities:1')).toBeUndefined(); // stale result was not kept
    expect(cache.get('catalog:categories')).toBe('cats');
  });

  it('fresh: true skips the cached value and stores the new one', async () => {
    const cache = new CacheService();
    await cache.wrap('d', 1000, async () => 1);
    expect(await cache.wrap('d', 1000, async () => 2, { fresh: true })).toBe(2);
    expect(await cache.wrap('d', 1000, async () => 3)).toBe(2);
  });
});
