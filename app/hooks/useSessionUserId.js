'use client';

import { useSyncExternalStore } from 'react';
import { createClient } from '@/utils/supabase/client';

/**
 * One shared "who is signed in" subscription for the whole tab.
 *
 * Product grids mount dozens of consumers (every wishlist heart) and the navbar
 * bell wants the same answer. Letting each of them call `auth.getSession()` and
 * `onAuthStateChange()` meant dozens of session reads and dozens of listeners
 * firing on every token refresh, all during hydration — the exact moment the
 * page needs its main thread.
 *
 * The store is module level: the first subscriber starts the single
 * subscription, everyone else just reads the snapshot.
 */

const listeners = new Set();
let started = false;
let userId; // undefined = unknown, null = signed out, string = signed in

function publish(next) {
    if (userId === next) return;
    userId = next;
    listeners.forEach((listener) => listener());
}

function start() {
    if (started || typeof window === 'undefined') return;
    started = true;

    const supabase = createClient();

    supabase.auth
        .getSession()
        .then(({ data }) => publish(data?.session?.user?.id ?? null))
        .catch(() => publish(null));

    supabase.auth.onAuthStateChange((_event, session) => {
        publish(session?.user?.id ?? null);
    });
}

function subscribe(listener) {
    start();
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

const getSnapshot = () => userId;
const getServerSnapshot = () => undefined;

export function useSessionUserId() {
    return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
