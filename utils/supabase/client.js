import { createBrowserClient } from '@supabase/ssr'
import { clearAllUserCaches } from '@/lib/clientCache'
import { createResilientFetch } from './fetch'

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

function readAccessTokenFromAuthCookies() {
    if (typeof document === 'undefined' || !document.cookie) return null
    try {
        const chunksByKey = new Map()
        for (const entry of document.cookie.split(';')) {
            const eqIdx = entry.indexOf('=')
            if (eqIdx === -1) continue
            const name = entry.slice(0, eqIdx).trim()
            const match = name.match(/^(sb-[^=]+-auth-token)(?:\.(\d+))?$/)
            if (!match) continue
            const baseKey = match[1]
            const chunkIdx = match[2] !== undefined ? Number(match[2]) : -1
            const rawVal = entry.slice(eqIdx + 1).trim()
            const val = rawVal ? decodeURIComponent(rawVal) : ''
            if (!chunksByKey.has(baseKey)) chunksByKey.set(baseKey, [])
            chunksByKey.get(baseKey).push({ idx: chunkIdx, val })
        }

        for (const parts of chunksByKey.values()) {
            parts.sort((a, b) => a.idx - b.idx)
            const combined = parts.map((p) => p.val).join('')
            if (!combined) continue
            let jsonStr = combined
            if (combined.startsWith('base64-')) {
                const b64 = combined.slice(7).replace(/-/g, '+').replace(/_/g, '/')
                const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
                const binary = atob(padded)
                const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
                jsonStr = new TextDecoder().decode(bytes)
            }
            const parsed = JSON.parse(jsonStr)
            if (parsed?.access_token) return parsed.access_token
        }
    } catch {
        // Ignore malformed cookies; local sign-out still proceeds
    }
    return null
}

function clearSupabaseAuthCookies() {
    if (typeof document === 'undefined' || !document.cookie) return
    const isHttps = typeof window !== 'undefined' && window.location?.protocol === 'https:'
    for (const entry of document.cookie.split(';')) {
        const eqIdx = entry.indexOf('=')
        const name = (eqIdx === -1 ? entry : entry.slice(0, eqIdx)).trim()
        if (!name || !/^sb-.*-auth-token/.test(name)) continue
        document.cookie = `${name}=; Max-Age=0; path=/; SameSite=Lax`
        if (isHttps) {
            document.cookie = `${name}=; Max-Age=0; path=/; SameSite=Lax; Secure`
        }
    }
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
