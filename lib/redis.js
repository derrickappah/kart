import { Redis } from '@upstash/redis';

let redis;

try {
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
    redis = new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL,
      token: process.env.UPSTASH_REDIS_REST_TOKEN,
      /**
       * Upstash defaults its pipeline fetch to `cache: "no-store"`, which makes
       * Next bail out of static generation ("used no-store fetch") and turns
       * every page that touches the cache into a dynamic render. Opting into
       * `force-cache` lets those pages stay prerendered/ISR-cached.
       */
      cache: 'force-cache',
    });
  } else {
    console.warn('Upstash Redis credentials are not defined in environment variables.');
  }
} catch (error) {
  console.error('Failed to initialize Upstash Redis client:', error);
}

export default redis;
export { redis };
