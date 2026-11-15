'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import useSWR from 'swr';

const USER_CACHE_PREFIX = 'kart:v1:user:';
const PRODUCT_PREVIEW_KEY = 'kart:v1:product-previews';
const MAX_LOCAL_VALUE_CHARS = 450_000;
const MAX_PRODUCT_PREVIEWS = 25;

const previewMemory = new Map();

function canUseStorage(storage) {
    return typeof window !== 'undefined' && typeof storage !== 'undefined';
}

export function readUserCache(key, userId, maxAgeMs = 24 * 60 * 60 * 1000) {
    if (!userId || !canUseStorage(window.localStorage)) return undefined;
    try {
        const raw = window.localStorage.getItem(`${USER_CACHE_PREFIX}${userId}:${key}`);
        if (!raw) return undefined;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return undefined;
        if (maxAgeMs > 0 && typeof parsed.ts === 'number' && Date.now() - parsed.ts > maxAgeMs) {
            return undefined;
        }
        return parsed.data;
    } catch {
        return undefined;
    }
}

export function writeUserCache(key, userId, data) {
    if (!userId || data === undefined || !canUseStorage(window.localStorage)) return;
    try {
        const serialized = JSON.stringify({ ts: Date.now(), data });
        if (serialized.length > MAX_LOCAL_VALUE_CHARS) return;
        window.localStorage.setItem(`${USER_CACHE_PREFIX}${userId}:${key}`, serialized);
    } catch {
        // Ignore quota / private browsing errors
    }
}

export function clearAllUserCaches() {
    if (!canUseStorage(window.localStorage)) return;
    try {
        const keysToDelete = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
            const k = window.localStorage.key(i);
            if (k && (k.startsWith(USER_CACHE_PREFIX) || k === 'kart:wishlist-ids')) {
                keysToDelete.push(k);
            }
        }
        keysToDelete.forEach((k) => window.localStorage.removeItem(k));
    } catch {
        // Ignore storage errors
    }
}

export function seedProductPreview(product) {
    if (!product || !product.id) return;
    const id = String(product.id);
    const snapshot = {
        id: product.id,
        title: product.title,
        price: product.price,
        image_url: product.image_url || product.images?.[0] || null,
        images: Array.isArray(product.images) && product.images.length > 0
            ? product.images
            : (product.image_url ? [product.image_url] : []),
        condition: product.condition || null,
        campus: product.campus || null,
        category: product.category || null,
        description: product.description || null,
        seller_id: product.seller_id || null,
        seller: product.seller || null,
        status: product.status || 'Active',
        created_at: product.created_at || null,
    };

    previewMemory.delete(id);
    previewMemory.set(id, snapshot);
    if (previewMemory.size > MAX_PRODUCT_PREVIEWS) {
        const oldest = previewMemory.keys().next().value;
        if (oldest !== undefined) previewMemory.delete(oldest);
    }

    if (typeof window !== 'undefined' && canUseStorage(window.sessionStorage)) {
        try {
            const existingRaw = window.sessionStorage.getItem(PRODUCT_PREVIEW_KEY);
            const existing = existingRaw ? JSON.parse(existingRaw) : {};
            const next = { ...(existing && typeof existing === 'object' ? existing : {}), [id]: snapshot };
            const keys = Object.keys(next);
            if (keys.length > MAX_PRODUCT_PREVIEWS) {
                delete next[keys[0]];
            }
            window.sessionStorage.setItem(PRODUCT_PREVIEW_KEY, JSON.stringify(next));
        } catch {
            // Ignore sessionStorage errors
        }
    }
}

export function getProductPreview(id) {
    if (!id) return null;
    const key = String(id);
    if (previewMemory.has(key)) return previewMemory.get(key);
    if (typeof window !== 'undefined' && canUseStorage(window.sessionStorage)) {
        try {
            const raw = window.sessionStorage.getItem(PRODUCT_PREVIEW_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            const found = parsed?.[key] || null;
            if (found) previewMemory.set(key, found);
            return found;
        } catch {
            return null;
        }
    }
    return null;
}

/**
 * Hook combining SWR with user-scoped localStorage persistence and optional
 * auth-gate redirect (only redirects once `userId === null`, never while `undefined`).
 */
export function usePersistedSWR(cacheKey, userId, fetcher, {
    requireAuth = true,
    dedupingInterval = 15_000,
    revalidateOnFocus = false,
} = {}) {
    const router = useRouter();
    const fallbackData = userId ? readUserCache(cacheKey, userId) : undefined;

    const swr = useSWR(
        userId ? [cacheKey, userId] : null,
        ([, uid]) => fetcher(uid),
        {
            fallbackData,
            dedupingInterval,
            revalidateOnFocus,
            keepPreviousData: true,
            onSuccess: (data) => {
                if (data !== undefined) {
                    writeUserCache(cacheKey, userId, data);
                }
            },
        }
    );

    useEffect(() => {
        if (requireAuth && userId === null) {
            router.replace('/login');
        }
    }, [requireAuth, userId, router]);

    return {
        ...swr,
        isBootstrapping: userId === undefined || (Boolean(userId) && swr.data === undefined && swr.isLoading),
    };
}
