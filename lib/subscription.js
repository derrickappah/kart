import { createPublicClient } from '../utils/supabase/public.js';
import { getOrSet } from './cache.js';

/**
 * Checks whether subscriptions are currently free/optional using anonymous public client
 * (never leaks user cookies into global cache and never caches DB errors as `false`).
 */
export async function checkIsSubscriptionFree() {
  try {
    return await getOrSet(
      'system:is_subscription_free',
      async () => {
        const supabase = createPublicClient();
        const { data: plans, error } = await supabase
          .from('subscription_plans')
          .select('price')
          .limit(50);

        if (error) {
          throw new Error(error.message);
        }
        if (!plans || plans.length === 0) {
          return false;
        }
        return plans.every((p) => parseFloat(p.price || 0) <= 0);
      },
      120,
      { staticSafe: false }
    );
  } catch (err) {
    console.error('[checkIsSubscriptionFree] Error checking plan prices:', err?.message || err);
    return false;
  }
}
