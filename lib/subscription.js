import { createClient } from '@/utils/supabase/server';
import { getOrSet } from '@/lib/cache';

/**
 * Checks whether subscriptions are currently free/optional.
 * Subscriptions are deemed free if every available subscription plan has price <= 0.
 * If there are no plans in the database, returns false (or defaults to paid logic).
 */
export async function checkIsSubscriptionFree() {
    return await getOrSet('system:is_subscription_free', async () => {
        try {
            const supabase = await createClient();
            const { data: plans, error } = await supabase
                .from('subscription_plans')
                .select('price');

            if (error || !plans || plans.length === 0) {
                return false;
            }

            // Free mode if all plans have price <= 0
            return plans.every(p => parseFloat(p.price || 0) <= 0);
        } catch (err) {
            console.error('[checkIsSubscriptionFree] Error checking plan prices:', err);
            return false;
        }
    }, 120);
}
