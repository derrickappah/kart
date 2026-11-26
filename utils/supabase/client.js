import { createBrowserClient } from '@supabase/ssr'
import { clearAllUserCaches } from '@/lib/clientCache'
import { createResilientFetch } from './fetch'
import {
    clearSupabaseAuthCookies,
    readAccessTokenFromAuthCookies,
    readUserIdFromAuthCookies,
} from './authCookie'

export { readUserIdFromAuthCookies }

let client
let suppressSignOutRefreshUntil = 0

const resilientBrowserFetch = createResilientFetch({
    timeoutMs: 10000,
    authTimeoutMs: 8000,
    uploadTimeoutMs: 60000,
    retryGetOnce: true,
})

export function createClient() {
    if (client) return client

    client = createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        {
            global: {
                fetch: resilientBrowserFetch,
            },
            cookieOptions: {
                maxAge: 400 * 24 * 60 * 60, // 400 days (maximum standard cookie lifetime)
                sameSite: 'lax',
                path: '/',
                secure: process.env.NODE_ENV === 'production',
            },
        }
    )

    return client
}

export function consumeSuppressSignOutRefresh() {
    if (Date.now() <= suppressSignOutRefreshUntil) {
        suppressSignOutRefreshUntil = 0
        return true
    }
    return false
}

/**
 * Clears local session state, auth cookies, and user caches synchronously so
 * the caller can navigate immediately, while revoking the session on Supabase
 * in the background with keepalive.
 */
export function instantSignOut() {
    if (typeof window === 'undefined') return

    suppressSignOutRefreshUntil = Date.now() + 3000

    const accessToken = readAccessTokenFromAuthCookies()
    clearSupabaseAuthCookies()
    clearAllUserCaches()
    document.documentElement.classList.remove('has-session')

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    if (accessToken && supabaseUrl && supabaseAnonKey) {
        fetch(`${supabaseUrl}/auth/v1/logout?scope=global`, {
            method: 'POST',
            headers: {
                apikey: supabaseAnonKey,
                Authorization: `Bearer ${accessToken}`,
            },
            keepalive: true,
        }).catch(() => {})
    }

    // Cookies are already removed, so signOut({ scope: 'local' }) skips any
    // network call and immediately emits SIGNED_OUT to client subscribers.
    void createClient().auth.signOut({ scope: 'local' }).catch(() => {})
}
