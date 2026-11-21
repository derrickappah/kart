'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { preload, useSWRConfig } from 'swr';
import { useSessionUserId } from '@/app/hooks/useSessionUserId';
import { readUserCache, writePublicCache, writeUserCache } from '@/lib/clientCache';
import { recordTabWake } from '@/lib/navStatus';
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
const RESUME_REWARM_AFTER_MS = 45_000;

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
    '/',
    '/marketplace',
    '/marketplace/categories',
    '/profile',
    '/subscriptions',
    '/login',
    '/signup',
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
    '/dashboard/seller/orders',
    '/dashboard/seller/analytics',
    '/dashboard/seller/promotions',
];

const DEFAULT_SHOP_API_URL = '/api/marketplace/products?page=1&limit=12&sort=newest';

async function warmDefaultShopFeed() {
    try {
        const data = await preload(DEFAULT_SHOP_API_URL, marketplaceFeedFetcher);
        if (data && !data.error && Array.isArray(data.products)) {
            writePublicCache(DEFAULT_SHOP_API_URL, data);
        }
    } catch {
        // ignore preload errors
    }
}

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
    const hiddenAtRef = useRef(0);

    const runWarmPass = useCallback(async (uid, isCancelled) => {
        if (shouldConserveData()) return;

        for (const route of PUBLIC_WARM_ROUTES) {
            if (isCancelled?.()) return;
            try {
                router.prefetch(route);
            } catch {
                // ignore prefetch errors
            }
        }
        warmDefaultShopFeed();
        prewarmVisualAssets();

        if (!uid) return;

        for (const route of AUTH_WARM_ROUTES) {
            if (isCancelled?.()) return;
            try {
                router.prefetch(route);
            } catch {
                // ignore prefetch errors
            }
        }

        // Gently refresh unread count in the background in case realtime socket slept
        mutate('/api/messages/unread-count');

        for (const [cacheKey, fetcher] of USER_WARM_BUNDLES) {
            if (isCancelled?.()) return;
            const cached = readUserCache(cacheKey, uid, 120000);
            if (cached !== undefined && cached !== null) {
                mutate([cacheKey, uid], cached, { revalidate: false });
                continue;
            }
            try {
                const fresh = await fetcher(uid);
                if (!isCancelled?.() && fresh !== undefined && fresh !== null) {
                    writeUserCache(cacheKey, uid, fresh);
                    mutate([cacheKey, uid], fresh, { revalidate: false });
                }
            } catch {
                // skip failed warmup; target page will retry
            }
        }
    }, [router, mutate]);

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
            warmDefaultShopFeed();
            prewarmVisualAssets();
        }, 1800);
    }, [router]);

    useEffect(() => {
        if (!userId || warmedUserRef.current === userId) return;
        if (shouldConserveData()) return;
        warmedUserRef.current = userId;

        let cancelled = false;
        const cancelIdle = scheduleIdle(() => {
            runWarmPass(userId, () => cancelled);
        }, 3000);

        return () => {
            cancelled = true;
            cancelIdle();
        };
    }, [userId, runWarmPass]);

    // Re-warm routes and clear expired link latches when returning after idle/sleep
    useEffect(() => {
        if (typeof window === 'undefined' || typeof document === 'undefined') return;

        let cancelled = false;
        let delayTimer = null;
        let cancelIdle = null;

        const scheduleResumeWarm = () => {
            recordTabWake();
            if (shouldConserveData()) return;
            if (delayTimer) clearTimeout(delayTimer);
            if (cancelIdle) cancelIdle();
            // Yield 600ms so an immediate user tap on return gets 100% network priority
            delayTimer = setTimeout(() => {
                cancelIdle = scheduleIdle(() => {
                    runWarmPass(userId, () => cancelled);
                }, 2500);
            }, 600);
        };

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'hidden') {
                hiddenAtRef.current = Date.now();
                return;
            }
            if (document.visibilityState === 'visible') {
                const awayMs = hiddenAtRef.current ? Date.now() - hiddenAtRef.current : 0;
                hiddenAtRef.current = 0;
                if (awayMs >= RESUME_REWARM_AFTER_MS) {
                    scheduleResumeWarm();
                }
            }
        };

        const handlePageShow = (event) => {
            if (event.persisted) {
                scheduleResumeWarm();
            }
        };

        const handleOnline = () => {
            scheduleResumeWarm();
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener('pageshow', handlePageShow);
        window.addEventListener('online', handleOnline);

        return () => {
            cancelled = true;
            if (delayTimer) clearTimeout(delayTimer);
            if (cancelIdle) cancelIdle();
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            window.removeEventListener('pageshow', handlePageShow);
            window.removeEventListener('online', handleOnline);
        };
    }, [userId, runWarmPass]);

    return null;
}
