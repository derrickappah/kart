'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import useSWR from 'swr';
import { createClient } from '@/utils/supabase/client';

const WISHLIST_KEY = '/api/wishlist';
const STORAGE_KEY = 'kart:wishlist-ids';

function readStoredIds() {
    if (typeof window === 'undefined') return undefined;
    try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return undefined;
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : undefined;
    } catch {
        return undefined;
    }
}

function writeStoredIds(ids) {
    if (typeof window === 'undefined') return;
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids.slice(0, 500)));
    } catch {
        // storage full / disabled — non fatal
    }
}

const fetcher = async (url) => {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    const json = await res.json();
    return Array.isArray(json?.ids) ? json.ids : [];
};

/**
 * Shared, deduped wishlist state.
 *
 * One request per session (deduped + cached for a minute) and seeded from
 * localStorage so hearts paint correctly before the network settles. This lets
 * the server render product grids without knowing who the visitor is.
 */
export function useWishlistIds() {
    const [supabase] = useState(() => createClient());
    const [userId, setUserId] = useState(undefined);

    useEffect(() => {
        let active = true;
        supabase.auth
            .getSession()
            .then(({ data }) => {
                if (active) setUserId(data?.session?.user?.id ?? null);
            })
            .catch(() => {
                if (active) setUserId(null);
            });

        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
            if (active) setUserId(session?.user?.id ?? null);
        });

        return () => {
            active = false;
            subscription.unsubscribe();
        };
    }, [supabase]);

    const { data, mutate } = useSWR(userId ? WISHLIST_KEY : null, fetcher, {
        fallbackData: readStoredIds(),
        dedupingInterval: 60_000,
        revalidateOnFocus: false,
        keepPreviousData: true,
    });

    useEffect(() => {
        if (Array.isArray(data)) writeStoredIds(data);
    }, [data]);

    const ids = useMemo(() => (Array.isArray(data) ? data : []), [data]);

    const setSaved = useCallback(
        (productId, saved) => {
            mutate(
                (current) => {
                    const base = Array.isArray(current) ? current : [];
                    const without = base.filter((id) => id !== productId);
                    return saved ? [productId, ...without] : without;
                },
                { revalidate: false }
            );
        },
        [mutate]
    );

    return { ids, setSaved, refresh: mutate };
}
