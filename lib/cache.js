import redis from './redis.js';

/**
 * Default cache TTL in seconds (e.g. 60 seconds)
 */
const DEFAULT_TTL = 60;

/**
 * In-process fallback cache.
 *
 * The remote cache is the right place for sharing across instances, but it can
 * fail (rate limiting, network, cold credentials) and a failure must never turn
 * a cached page into a per-request database round trip. A tiny TTL map gives
 * warm instances the same fast path regardless of remote health.
 */
const MEMORY_MAX_ENTRIES = 500;
const memory = new Map(); // key -> { value, expiresAt }

/**
 * Remote-cache warnings can fire on every request while the provider is down,
 * which drowns out useful logs. Emit each distinct failure at most once a minute.
 */
const warnTimestamps = new Map();
function warnThrottled(message) {
  const now = Date.now();
  const last = warnTimestamps.get(message) || 0;
  if (now - last < 60_000) return;
  warnTimestamps.set(message, now);
  console.warn(`[cache] ${message}`);
}

function memoryGet(key) {
  const entry = memory.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    memory.delete(key);
    return undefined;
  }
  // Refresh recency so hot keys survive eviction.
  memory.delete(key);
  memory.set(key, entry);
  return entry.value;
}

function memorySet(key, value, ttlSeconds) {
  if (ttlSeconds <= 0) return;
  if (memory.size >= MEMORY_MAX_ENTRIES) {
    const oldest = memory.keys().next().value;
    if (oldest !== undefined) memory.delete(oldest);
  }
  memory.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}

/**
 * Retrieve cached data or fetch and cache if missing.
 * Gracefully handles Redis offline/error scenarios by falling back to the
 * in-process cache and, ultimately, the fetcher.
 *
 * @param {string} key - Cache key
 * @param {Function} fetcher - Async function returning the data to cache
 * @param {number} ttlSeconds - Time-To-Live in seconds (default: 60)
 * @returns {Promise<any>}
 */
export async function getOrSet(key, fetcher, ttlSeconds = DEFAULT_TTL) {
  const local = memoryGet(key);
  if (local !== undefined) return local;

  if (redis) {
    try {
      const cached = await redis.get(key);
      if (cached !== null && cached !== undefined) {
        memorySet(key, cached, ttlSeconds);
        return cached;
      }
    } catch (err) {
      warnThrottled(`Cache GET failed for key ${key}: ${err?.message || err}`);
    }
  }

  const freshData = await fetcher();

  if (freshData !== undefined) {
    memorySet(key, freshData, ttlSeconds);
    if (redis && ttlSeconds > 0) {
      try {
        await redis.set(key, freshData, { ex: ttlSeconds });
      } catch (err) {
        warnThrottled(`Cache SET failed for key ${key}: ${err?.message || err}`);
      }
    }
  }

  return freshData;
}

/**
 * Get raw cached value.
 * @param {string} key
 * @returns {Promise<any|null>}
 */
export async function getCache(key) {
  const local = memoryGet(key);
  if (local !== undefined) return local;
  if (!redis) return null;
  try {
    return await redis.get(key);
  } catch (err) {
    warnThrottled(`Cache GET failed for key ${key}: ${err?.message || err}`);
    return null;
  }
}

/**
 * Set raw cached value with TTL.
 * @param {string} key
 * @param {any} value
 * @param {number} ttlSeconds
 */
export async function setCache(key, value, ttlSeconds = DEFAULT_TTL) {
  memorySet(key, value, ttlSeconds);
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
 * Invalidate a single key or pattern of keys.
 * @param {string} keyOrPattern
 */
export async function deleteCache(keyOrPattern) {
  if (keyOrPattern.includes('*')) {
    const prefix = keyOrPattern.replace(/\*$/, '');
    for (const key of memory.keys()) {
      if (key.startsWith(prefix)) memory.delete(key);
    }
  } else {
    memory.delete(keyOrPattern);
  }

  if (!redis) return;
  try {
    if (keyOrPattern.includes('*')) {
      const keys = await redis.keys(keyOrPattern);
      if (keys && keys.length > 0) {
        await redis.del(...keys);
      }
    } else {
      await redis.del(keyOrPattern);
    }
  } catch (err) {
    warnThrottled(`Cache DEL failed for ${keyOrPattern}: ${err?.message || err}`);
  }
}
export default {
  getOrSet,
  getCache,
  setCache,
  deleteCache,
};
