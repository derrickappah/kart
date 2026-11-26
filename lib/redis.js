import { Redis } from '@upstash/redis';

let redis = null;
let redisStatic = null;

function createRedisClient(cacheMode) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    return null;
  }

  return new Redis({
    url,
    token,
    cache: cacheMode,
  });
}

try {
  // Runtime client: always bypasses Next.js fetch cache (`no-store`) for
  // rate limits, distributed locks, counters, presence, and live cache reads.
  redis = createRedisClient('no-store');
  // Static/ISR client: permits Next.js prerendering/ISR pages (`app/page.js`)
  // to stay statically/ISR-cached instead of bailing out on `no-store`.
  redisStatic = createRedisClient('force-cache');

  if (!redis) {
    console.warn('[redis] Upstash Redis credentials are not defined; using local fallbacks.');
  }
} catch (error) {
  console.error('[redis] Failed to initialize Upstash Redis client:', error);
}

export function isRedisConfigured() {
  return Boolean(redis);
}

export default redis;
export { redis, redisStatic };
