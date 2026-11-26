'use client';

import { useSyncExternalStore } from 'react';
import { createClient, readUserIdFromAuthCookies } from '@/utils/supabase/client';

/**
 * One shared "who is signed in" subscription for the whole tab.
 *
 * Self-heals when a Server Action (e.g. email/password login or signup) sets
 * auth cookies and soft-navigates without firing a client-side `SIGNED_IN` event.
 */

const listeners = new Set();
let started = false;
let userId; // undefined = unknown, null = signed out, string = signed in

function publish(next) {
    if (userId === next) return;
    userId = next;
    listeners.forEach((listener) => listener());
}

function hydrateFromSupabase() {
    if (typeof window === 'undefined') return;
    const supabase = createClient();
    supabase.auth
        .getSession()
        .then(({ data }) => {
            const resolved = data?.session?.user?.id ?? readUserIdFromAuthCookies() ?? null;
            publish(resolved);
        })
        .catch(() => {
            publish(readUserIdFromAuthCookies() ?? null);
        });
}

/**
 * Synchronizes the shared session store with cookies and Supabase client state.
 * Call after any Server Action login/signup or when cookies change out-of-band.
 */
export function syncSessionUserId(explicitUserId) {
    if (typeof window === 'undefined') return null;

    if (explicitUserId !== undefined) {
        publish(explicitUserId || null);
        if (explicitUserId) {
            hydrateFromSupabase();
        }
        return explicitUserId || null;
    }

    const cookieUid = readUserIdFromAuthCookies();
    if (cookieUid) {
        publish(cookieUid);
    }
    hydrateFromSupabase();
    return cookieUid;
}

function start() {
    if (started || typeof window === 'undefined') return;
    started = true;

    const initialCookieUid = readUserIdFromAuthCookies();
    if (initialCookieUid) {
        userId = initialCookieUid;
    }

    const supabase = createClient();
    hydrateFromSupabase();

    supabase.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_OUT') {
            publish(null);
            return;
        }
        publish(session?.user?.id ?? readUserIdFromAuthCookies() ?? null);
    });
}

function subscribe(listener) {
    start();
    listeners.add(listener);

    // If a Server Action wrote an auth cookie while the SPA stayed mounted,
    // immediately pick it up instead of leaving `userId` stuck at `null`.
    if (typeof window !== 'undefined' && !userId) {
        const cookieUid = readUserIdFromAuthCookies();
        if (cookieUid) {
            syncSessionUserId(cookieUid);
        }
    }

    return () => {
        listeners.delete(listener);
    };
}

const getSnapshot = () => {
    if (typeof window !== 'undefined' && !userId) {
        const cookieUid = readUserIdFromAuthCookies();
        if (cookieUid) {
            userId = cookieUid;
        }
    }
    return userId;
};
const getServerSnapshot = () => undefined;

export function useSessionUserId() {
    return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
