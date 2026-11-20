'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { preload, useSWRConfig } from 'swr';
import { useSessionUserId } from '@/app/hooks/useSessionUserId';
import { readUserCache, writeUserCache } from '@/lib/clientCache';
import { marketplaceFeedFetcher } from '@/app/marketplace/MarketplaceFeed';
import {
    fetchNotificationsBundle,
    fetchOrdersBundle,
    fetchProfileBundle,
    fetchSellerAccessBundle,
    fetchSellerHubBundle,
    fetchWalletBundle,
    fetchWishlistBundle,
} from '@/lib/accountBundles';
import { fetchConversations } from '@/components/messages/ConversationList';
import { EMPTY_STATE_ASSET_PATHS } from '@/components/EmptyStateIllustration';
import { CATEGORY_ASSET_PATHS } from '@/utils/categories';

const warmedImageCache = new Set();

function prewarmVisualAssets() {
    if (typeof window === 'undefined' || typeof window.Image === 'undefined') return;
    for (const src of [...EMPTY_STATE_ASSET_PATHS, ...CATEGORY_ASSET_PATHS]) {
        if (warmedImageCache.has(src)) continue;
        warmedImageCache.add(src);
        try {
            const img = new window.Image();
            img.decoding = 'async';
            img.src = src;
            if (typeof img.decode === 'function') {
                img.decode().catch(() => {});
            }
        } catch {
            // ignore prewarm failures
        }
    }
}

const PUBLIC_WARM_ROUTES = [
    '/marketplace',
    '/marketplace/categories',
    '/profile',
];

const AUTH_WARM_ROUTES = [
    '/dashboard/orders',
    '/dashboard/wallet',
    '/dashboard/wishlist',
    '/dashboard/notifications',
    '/dashboard/settings',
    '/dashboard/messages',
    '/dashboard/seller',
    '/dashboard/seller/create',
    '/dashboard/seller/listings',
];

const DEFAULT_SHOP_API_URL = '/api/marketplace/products?page=1&limit=12&sort=newest';

const USER_WARM_BUNDLES = [
    ['profile-bundle', fetchProfileBundle],
    ['wishlist-bundle', fetchWishlistBundle],
    ['orders-bundle', fetchOrdersBundle],
    ['notifications-bundle', fetchNotificationsBundle],
    ['conversations', fetchConversations],
    ['wallet-bundle', fetchWalletBundle],
    ['seller-hub-bundle', fetchSellerHubBundle],
    ['seller-access', fetchSellerAccessBundle],
];

function shouldConserveData() {
    if (typeof navigator === 'undefined') return false;
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (!conn) return false;
    if (conn.saveData) return true;
    const effectiveType = String(conn.effectiveType || '').toLowerCase();
    return effectiveType === 'slow-2g' || effectiveType === '2g';
}

function scheduleIdle(cb, timeout = 2500) {
    if (typeof window === 'undefined') return () => {};
    if (typeof window.requestIdleCallback === 'function') {
        const handle = window.requestIdleCallback(cb, { timeout });
        return () => window.cancelIdleCallback(handle);
    }
    const timer = window.setTimeout(cb, 350);
    return () => window.clearTimeout(timer);
}

export default function InstantNavWarmer() {
    const router = useRouter();
    const userId = useSessionUserId();
    const { mutate } = useSWRConfig();
    const warmedPublicRef = useRef(false);
    const warmedUserRef = useRef(null);

    useEffect(() => {
        if (warmedPublicRef.current) return;
        if (shouldConserveData()) return;
        warmedPublicRef.current = true;

        return scheduleIdle(() => {
            for (const route of PUBLIC_WARM_ROUTES) {
                try {
                    router.prefetch(route);
                } catch {
                    // ignore prefetch errors
                }
            }
            try {
                preload(DEFAULT_SHOP_API_URL, marketplaceFeedFetcher);
            } catch {
                // ignore preload errors
            }
            prewarmVisualAssets();
        }, 1800);
    }, [router]);

    useEffect(() => {
        if (!userId || warmedUserRef.current === userId) return;
        if (shouldConserveData()) return;
        warmedUserRef.current = userId;

        let cancelled = false;
        const cancelIdle = scheduleIdle(async () => {
            if (cancelled) return;

            for (const route of AUTH_WARM_ROUTES) {
                if (cancelled) return;
                try {
                    router.prefetch(route);
                } catch {
                    // ignore prefetch errors
                }
            }

            // Warm user account bundles sequentially when stale/absent so navigation feels instant
            for (const [cacheKey, fetcher] of USER_WARM_BUNDLES) {
                if (cancelled) return;
                const cached = readUserCache(cacheKey, userId, 120000);
                if (cached !== undefined && cached !== null) {
                    mutate([cacheKey, userId], cached, { revalidate: false });
                    continue;
                }
                try {
                    const fresh = await fetcher(userId);
                    if (!cancelled && fresh !== undefined && fresh !== null) {
                        writeUserCache(cacheKey, userId, fresh);
                        mutate([cacheKey, userId], fresh, { revalidate: false });
                    }
                } catch {
                    // skip failed warmup; target page will retry
                }
            }
        }, 3000);

        return () => {
            cancelled = true;
            cancelIdle();
        };
    }, [userId, router, mutate]);

    return null;
}
