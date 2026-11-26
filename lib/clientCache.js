'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import useSWR from 'swr';
import { readUserIdFromAuthCookies } from '@/utils/supabase/authCookie';

const USER_CACHE_PREFIX = 'kart:v1:user:';
const PUBLIC_CACHE_PREFIX = 'kart:v1:pub:';
const PUBLIC_CACHE_INDEX_KEY = 'kart:v1:pub-index';
const PRODUCT_PREVIEW_KEY = 'kart:v1:product-previews';
const CHAT_PREVIEW_KEY = 'kart:v1:chat-previews';
const FEED_STATE_KEY = 'kart:v1:feed-state';
const MAX_LOCAL_VALUE_CHARS = 450_000;
const MAX_PRODUCT_PREVIEWS = 40;
const MAX_CHAT_PREVIEWS = 30;
const MAX_PUBLIC_CACHE_ENTRIES = 20;

const previewMemory = new Map();
const chatPreviewMemory = new Map();
const feedStateMemory = new Map();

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

export function readPublicCache(key, maxAgeMs = 15 * 60 * 1000) {
    if (!key || !canUseStorage(window.localStorage)) return undefined;
    try {
        const raw = window.localStorage.getItem(`${PUBLIC_CACHE_PREFIX}${key}`);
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

export function writePublicCache(key, data) {
    if (!key || data === undefined || !canUseStorage(window.localStorage)) return;
    try {
        const serialized = JSON.stringify({ ts: Date.now(), data });
        if (serialized.length > MAX_LOCAL_VALUE_CHARS) return;
        const storageKey = `${PUBLIC_CACHE_PREFIX}${key}`;
        window.localStorage.setItem(storageKey, serialized);

        const rawIndex = window.localStorage.getItem(PUBLIC_CACHE_INDEX_KEY);
        const index = rawIndex ? JSON.parse(rawIndex) : [];
        const nextIndex = [storageKey, ...(Array.isArray(index) ? index.filter((k) => k !== storageKey) : [])];
        while (nextIndex.length > MAX_PUBLIC_CACHE_ENTRIES) {
            const evicted = nextIndex.pop();
            if (evicted) window.localStorage.removeItem(evicted);
        }
        window.localStorage.setItem(PUBLIC_CACHE_INDEX_KEY, JSON.stringify(nextIndex));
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
        chatPreviewMemory.clear();
        if (canUseStorage(window.sessionStorage)) {
            window.sessionStorage.removeItem(CHAT_PREVIEW_KEY);
        }
    } catch {
        // Ignore storage errors
    }
}

export function seedProductPreview(product) {
    if (!product || !product.id) return;
    const id = String(product.id);
    const existing = previewMemory.get(id);
    const snapshot = {
        ...(existing || {}),
        id: product.id,
        title: product.title ?? existing?.title ?? '',
        price: product.price ?? existing?.price ?? 0,
        image_url: product.image_url || product.images?.[0] || existing?.image_url || null,
        images: Array.isArray(product.images) && product.images.length > 0
            ? product.images
            : (product.image_url ? [product.image_url] : (existing?.images || [])),
        condition: product.condition || existing?.condition || null,
        campus: product.campus || existing?.campus || null,
        category: product.category || existing?.category || null,
        description: product.description || existing?.description || null,
        seller_id: product.seller_id || existing?.seller_id || null,
        seller: product.seller || existing?.seller || null,
        status: product.status || existing?.status || 'Active',
        created_at: product.created_at || existing?.created_at || null,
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
            const existingMap = existingRaw ? JSON.parse(existingRaw) : {};
            const next = { ...(existingMap && typeof existingMap === 'object' ? existingMap : {}), [id]: snapshot };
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

export function seedChatPreview(conv) {
    if (!conv || !conv.id) return;
    const id = String(conv.id);
    const snapshot = {
        id: conv.id,
        otherUser: conv.otherUser || null,
        product: conv.product || null,
    };
    chatPreviewMemory.delete(id);
    chatPreviewMemory.set(id, snapshot);
    if (chatPreviewMemory.size > MAX_CHAT_PREVIEWS) {
        const oldest = chatPreviewMemory.keys().next().value;
        if (oldest !== undefined) chatPreviewMemory.delete(oldest);
    }
    if (typeof window !== 'undefined' && canUseStorage(window.sessionStorage)) {
        try {
            const raw = window.sessionStorage.getItem(CHAT_PREVIEW_KEY);
            const map = raw ? JSON.parse(raw) : {};
            const next = { ...(map && typeof map === 'object' ? map : {}), [id]: snapshot };
            const keys = Object.keys(next);
            if (keys.length > MAX_CHAT_PREVIEWS) delete next[keys[0]];
            window.sessionStorage.setItem(CHAT_PREVIEW_KEY, JSON.stringify(next));
        } catch {
            // ignore
        }
    }
}

export function getChatPreview(id) {
    if (!id) return null;
    const key = String(id);
    if (chatPreviewMemory.has(key)) return chatPreviewMemory.get(key);
    if (typeof window !== 'undefined' && canUseStorage(window.sessionStorage)) {
        try {
            const raw = window.sessionStorage.getItem(CHAT_PREVIEW_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            const found = parsed?.[key] || null;
            if (found) chatPreviewMemory.set(key, found);
            return found;
        } catch {
            return null;
        }
    }
    return null;
}

export function saveFeedViewState(urlKey, state) {
    if (!urlKey || !state) return;
    const entry = { ...state, ts: Date.now() };
    feedStateMemory.set(urlKey, entry);
    if (feedStateMemory.size > 10) {
        const oldest = feedStateMemory.keys().next().value;
        if (oldest !== undefined) feedStateMemory.delete(oldest);
    }
    if (typeof window !== 'undefined' && canUseStorage(window.sessionStorage)) {
        try {
            const raw = window.sessionStorage.getItem(FEED_STATE_KEY);
            const map = raw ? JSON.parse(raw) : {};
            const next = { ...(map && typeof map === 'object' ? map : {}), [urlKey]: entry };
            const keys = Object.keys(next);
            if (keys.length > 8) delete next[keys[0]];
            window.sessionStorage.setItem(FEED_STATE_KEY, JSON.stringify(next));
        } catch {
            // ignore
        }
    }
}

export function readFeedViewState(urlKey, maxAgeMs = 15 * 60 * 1000) {
    if (!urlKey) return null;
    const mem = feedStateMemory.get(urlKey);
    if (mem && Date.now() - (mem.ts || 0) <= maxAgeMs) return mem;
    if (typeof window !== 'undefined' && canUseStorage(window.sessionStorage)) {
        try {
            const raw = window.sessionStorage.getItem(FEED_STATE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            const found = parsed?.[urlKey];
            if (found && Date.now() - (found.ts || 0) <= maxAgeMs) {
                feedStateMemory.set(urlKey, found);
                return found;
            }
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
        if (requireAuth && userId === null && !readUserIdFromAuthCookies()) {
            router.replace('/login');
        }
    }, [requireAuth, userId, router]);

    return {
        ...swr,
        isBootstrapping: userId === undefined || (Boolean(userId) && swr.data === undefined && swr.isLoading),
    };
}
