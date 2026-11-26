import crypto from 'crypto';
import redis, { redisStatic } from './redis.js';

const DEFAULT_TTL = 60;
const MEMORY_MAX_ENTRIES = 1000;
const memory = new Map(); // key -> { value, expiresAt, staleUntil }
const inflight = new Map(); // key -> Promise<any>
const namespaceMemory = new Map(); // nsKey -> version string
const warnTimestamps = new Map();

function warnThrottled(message) {
  const now = Date.now();
  const last = warnTimestamps.get(message) || 0;
  if (now - last < 60_000) return;
  warnTimestamps.set(message, now);
  console.warn(`[cache] ${message}`);
}

function getClient(staticSafe = false) {
  return staticSafe ? (redisStatic || redis) : redis;
}

function memoryGetEntry(key) {
  const entry = memory.get(key);
  if (!entry) return null;
  const now = Date.now();
  if (entry.staleUntil <= now) {
    memory.delete(key);
    return null;
  }
  memory.delete(key);
  memory.set(key, entry);
  return entry;
}

function memorySetEntry(key, value, ttlSeconds, staleSeconds = 0) {
  if (ttlSeconds <= 0 && staleSeconds <= 0) return;
  if (memory.size >= MEMORY_MAX_ENTRIES) {
    const oldest = memory.keys().next().value;
    if (oldest !== undefined) memory.delete(oldest);
  }
  const now = Date.now();
  memory.set(key, {
    value,
    expiresAt: now + ttlSeconds * 1000,
    staleUntil: now + (ttlSeconds + Math.max(0, staleSeconds)) * 1000,
  });
}

function runSingleflight(key, fn) {
  const existing = inflight.get(key);
  if (existing) return existing;
  const promise = Promise.resolve()
    .then(fn)
    .finally(() => {
      if (inflight.get(key) === promise) {
        inflight.delete(key);
      }
    });
  inflight.set(key, promise);
  return promise;
}

async function acquireLock(lockKey, lockTtlMs) {
  if (!redis) return null;
  const token = crypto.randomUUID();
  try {
    const res = await redis.set(lockKey, token, { nx: true, px: Math.max(500, lockTtlMs) });
    return res === 'OK' ? token : null;
  } catch {
    return null;
  }
}

async function releaseLock(lockKey, token) {
  if (!redis || !token) return;
  try {
    const current = await redis.get(lockKey);
    if (current === token) {
      await redis.del(lockKey);
    }
  } catch {
    // Let TTL expire naturally
  }
}

/**
 * Retrieve cached data with singleflight deduplication, Redis stampede lock,
 * and stale-while-revalidate serving.
 */
export async function getOrSetSWR(key, fetcher, options = {}) {
  const {
    ttlSeconds = DEFAULT_TTL,
    staleSeconds = Math.min(ttlSeconds * 2, 120),
    lockTtlMs = 5000,
    staticSafe = false,
  } = options;

  const now = Date.now();
  const local = memoryGetEntry(key);
  if (local) {
    if (local.expiresAt > now) {
      return local.value;
    }
    // Stale in-memory hit: trigger non-blocking refresh and return stale immediately
    void runSingleflight(`swr:${key}`, async () => {
      const fresh = await fetcher();
      if (fresh !== undefined) {
        await setCacheEnvelope(key, fresh, ttlSeconds, staleSeconds, staticSafe);
      }
      return fresh;
    }).catch((err) => warnThrottled(`Background SWR refresh failed for ${key}: ${err?.message || err}`));
    return local.value;
  }

  const client = getClient(staticSafe);
  if (client) {
    try {
      const raw = await client.get(key);
      if (raw && typeof raw === 'object' && '__swr' in raw) {
        if (raw.freshUntil > now) {
          const remFresh = Math.max(1, Math.ceil((raw.freshUntil - now) / 1000));
          memorySetEntry(key, raw.data, remFresh, staleSeconds);
          return raw.data;
        }
        if (raw.staleUntil > now) {
          memorySetEntry(key, raw.data, 0, Math.max(1, Math.ceil((raw.staleUntil - now) / 1000)));
          void runSingleflight(`swr:${key}`, async () => {
            const lockToken = await acquireLock(`lock:swr:${key}`, lockTtlMs);
            if (!lockToken && redis) return raw.data;
            try {
              const fresh = await fetcher();
              if (fresh !== undefined) {
                await setCacheEnvelope(key, fresh, ttlSeconds, staleSeconds, staticSafe);
              }
              return fresh;
            } finally {
              await releaseLock(`lock:swr:${key}`, lockToken);
            }
          }).catch((err) => warnThrottled(`Redis background SWR refresh failed for ${key}: ${err?.message || err}`));
          return raw.data;
        }
      } else if (raw !== null && raw !== undefined) {
        memorySetEntry(key, raw, ttlSeconds, staleSeconds);
        return raw;
      }
    } catch (err) {
      warnThrottled(`Cache GET failed for key ${key}: ${err?.message || err}`);
    }
  }

  return runSingleflight(key, async () => {
    const lockKey = `lock:swr:${key}`;
    const lockToken = await acquireLock(lockKey, lockTtlMs);
    if (!lockToken && redis && !staticSafe) {
      // Another instance holds the stampede lock — wait briefly and re-read Redis before hitting DB
      await new Promise((r) => setTimeout(r, 120));
      try {
        const waited = await redis.get(key);
        if (waited && typeof waited === 'object' && '__swr' in waited) {
          memorySetEntry(key, waited.data, ttlSeconds, staleSeconds);
          return waited.data;
        }
        if (waited !== null && waited !== undefined) {
          memorySetEntry(key, waited, ttlSeconds, staleSeconds);
          return waited;
        }
      } catch {
        // Fall through to fetcher
      }
    }

    try {
      const freshData = await fetcher();
      if (freshData !== undefined) {
        await setCacheEnvelope(key, freshData, ttlSeconds, staleSeconds, staticSafe);
      }
      return freshData;
    } finally {
      await releaseLock(lockKey, lockToken);
    }
  });
}

async function setCacheEnvelope(key, data, ttlSeconds, staleSeconds, staticSafe = false) {
  memorySetEntry(key, data, ttlSeconds, staleSeconds);
  const client = getClient(staticSafe);
  if (!client || (ttlSeconds <= 0 && staleSeconds <= 0)) return false;
  const now = Date.now();
  const totalTtl = Math.max(1, Math.ceil(ttlSeconds + Math.max(0, staleSeconds)));
  const envelope = {
    __swr: 1,
    data,
    freshUntil: now + ttlSeconds * 1000,
    staleUntil: now + totalTtl * 1000,
  };
  try {
    await client.set(key, envelope, { ex: totalTtl });
    return true;
  } catch (err) {
    warnThrottled(`Cache SET failed for key ${key}: ${err?.message || err}`);
    return false;
  }
}

/**
 * Backward-compatible getOrSet backed by singleflight + optional static-safe client.
 */
export async function getOrSet(key, fetcher, ttlSeconds = DEFAULT_TTL, options = {}) {
  return getOrSetSWR(key, fetcher, {
    ttlSeconds,
    staleSeconds: options.staleSeconds ?? 0,
    staticSafe: options.staticSafe ?? true,
  });
}

export async function getCache(key, { staticSafe = false } = {}) {
  const local = memoryGetEntry(key);
  if (local && local.expiresAt > Date.now()) return local.value;

  const client = getClient(staticSafe);
  if (!client) return null;
  try {
    const raw = await client.get(key);
    if (raw && typeof raw === 'object' && '__swr' in raw) {
      if (raw.staleUntil > Date.now()) {
        return raw.data;
      }
      return null;
    }
    return raw;
  } catch (err) {
    warnThrottled(`Cache GET failed for key ${key}: ${err?.message || err}`);
    return null;
  }
}

export async function setCache(key, value, ttlSeconds = DEFAULT_TTL) {
  memorySetEntry(key, value, ttlSeconds, 0);
  if (!redis) return false;
  try {
    if (ttlSeconds > 0) {
      await redis.set(key, value, { ex: ttlSeconds });
    } else {
      await redis.set(key, value);
    }
    return true;
  } catch (err) {
    warnThrottled(`Cache SET failed for key ${key}: ${err?.message || err}`);
    return false;
  }
}

/**
 * O(1) Namespace version read (replaces O(N) wildcard KEYS invalidation).
 */
export async function getCacheNamespaceVersion(namespace, { staticSafe = false } = {}) {
  const nsKey = `ns:${namespace}`;
  const mem = namespaceMemory.get(nsKey);
  if (mem && Date.now() - mem.fetchedAt < 5000) {
    return mem.version;
  }

  const client = getClient(staticSafe);
  if (!client) return mem?.version || '1';
  try {
    const val = await client.get(nsKey);
    const version = val !== null && val !== undefined ? String(val) : '1';
    namespaceMemory.set(nsKey, { version, fetchedAt: Date.now() });
    return version;
  } catch {
    return mem?.version || '1';
  }
}

export async function bumpCacheNamespace(namespace) {
  const nsKey = `ns:${namespace}`;
  if (!redis) {
    const next = String(Number(namespaceMemory.get(nsKey)?.version || 1) + 1);
    namespaceMemory.set(nsKey, { version: next, fetchedAt: Date.now() });
    return next;
  }
  try {
    const next = await redis.incr(nsKey);
    const version = String(next);
    namespaceMemory.set(nsKey, { version, fetchedAt: Date.now() });
    return version;
  } catch (err) {
    warnThrottled(`Namespace bump failed for ${namespace}: ${err?.message || err}`);
    return null;
  }
}

/**
 * Invalidate a single key or wildcard pattern using cursor SCAN (never blocking KEYS).
 */
export async function deleteCache(keyOrPattern) {
  if (keyOrPattern.includes('*')) {
    const prefix = keyOrPattern.replace(/\*$/, '');
    for (const key of memory.keys()) {
      if (key.startsWith(prefix)) memory.delete(key);
    }
    // Map common legacy wildcard patterns to O(1) namespace bumps
    if (keyOrPattern.startsWith('marketplace:feed')) {
      await bumpCacheNamespace('marketplace:feed');
    }
  } else {
    memory.delete(keyOrPattern);
  }

  if (!redis) return;
  try {
    if (keyOrPattern.includes('*')) {
      let cursor = 0;
      let loops = 0;
      do {
        const res = await redis.scan(cursor, { match: keyOrPattern, count: 100 });
        cursor = Number(res?.[0] ?? 0);
        const batch = Array.isArray(res?.[1]) ? res[1] : [];
        if (batch.length > 0) {
          await redis.del(...batch);
        }
        loops += 1;
      } while (cursor !== 0 && loops < 20);
    } else {
      await redis.del(keyOrPattern);
    }
  } catch (err) {
    warnThrottled(`Cache DEL failed for ${keyOrPattern}: ${err?.message || err}`);
  }
}

export async function invalidateProductCaches(productIds = []) {
  const ids = (Array.isArray(productIds) ? productIds : [productIds]).filter(Boolean);
  await Promise.allSettled([
    bumpCacheNamespace('marketplace:feed'),
    bumpCacheNamespace('home'),
    deleteCache('home:ads:active'),
    deleteCache('home:products:latest'),
    ...ids.flatMap((id) => [
      deleteCache(`product:${id}:details`),
      deleteCache(`product:card:v1:${id}`),
    ]),
  ]);
}

export async function invalidatePlatformSettingsCache() {
  await Promise.allSettled([
    deleteCache('settings:platform'),
    deleteCache('settings:public:v1'),
    bumpCacheNamespace('home'),
  ]);
}

export async function invalidateCampusesCache() {
  await deleteCache('campuses:all:v1');
}

export async function invalidateProfileCache(userId) {
  if (!userId) return;
  await deleteCache(`profile:public:v2:${userId}`);
}

export async function invalidateSubscriptionCaches() {
  await Promise.allSettled([
    deleteCache('plans:subscription'),
    deleteCache('system:is_subscription_free'),
  ]);
}

export function _clearMemoryCacheForTests() {
  memory.clear();
  inflight.clear();
  namespaceMemory.clear();
}

export default {
  getOrSet,
  getOrSetSWR,
  getCache,
  setCache,
  deleteCache,
  getCacheNamespaceVersion,
  bumpCacheNamespace,
  invalidateProductCaches,
  invalidatePlatformSettingsCache,
  invalidateCampusesCache,
  invalidateProfileCache,
  invalidateSubscriptionCaches,
};
