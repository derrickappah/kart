'use server';

import { getMarketplaceProducts } from '@/lib/marketplaceFeed';

/**
 * Fetch a paginated batch of marketplace products with all active filters.
 * Delegates to the public cacheable helper so callers remain compatible.
 */
export async function fetchMarketplaceProducts(params = {}) {
    const res = await getMarketplaceProducts(params);
    return {
        ...res,
        wishlistIds: [],
    };
}
