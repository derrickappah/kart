import { createServerClient } from '@supabase/ssr'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { cookies, headers } from 'next/headers'
import { createResilientFetch } from './fetch'

const timedServerFetch = createResilientFetch({ timeoutMs: 6000, retryGetOnce: false })

function extractBearerToken(authHeader) {
    if (!authHeader || typeof authHeader !== 'string') return null
    const match = authHeader.match(/^Bearer\s+(.+)$/i)
    return match ? match[1].trim() || null : null
}

function createBearerSupabaseClient(accessToken) {
    const client = createSupabaseClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        {
            global: {
                fetch: timedServerFetch,
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                },
            },
            auth: {
                autoRefreshToken: false,
                persistSession: false,
                detectSessionInUrl: false,
            },
        }
    )

    // Bind getUser() and getClaims() to the provided Bearer JWT when called without explicit jwt arg
    const originalGetUser = client.auth.getUser.bind(client.auth)
    client.auth.getUser = (jwt) => originalGetUser(jwt ?? accessToken)

    if (typeof client.auth.getClaims === 'function') {
        const originalGetClaims = client.auth.getClaims.bind(client.auth)
        client.auth.getClaims = (jwt, options) => originalGetClaims(jwt ?? accessToken, options)
    }

    return client
}

export async function createClient(request = null) {
    let authHeader = request?.headers?.get?.('authorization') ?? null
    if (!authHeader) {
        try {
            const headerStore = await headers()
            authHeader = headerStore.get('authorization')
        } catch {
            authHeader = null
        }
    }

    const bearerToken = extractBearerToken(authHeader)
    if (bearerToken) {
        return createBearerSupabaseClient(bearerToken)
    }

    const cookieStore = await cookies()

    return createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        {
            global: {
                fetch: timedServerFetch,
            },
            cookieOptions: {
                maxAge: 400 * 24 * 60 * 60,
                sameSite: 'lax',
                path: '/',
                secure: process.env.NODE_ENV === 'production',
            },
            cookies: {
                getAll() {
                    return cookieStore.getAll()
                },
                setAll(cookiesToSet) {
                    try {
                        cookiesToSet.forEach(({ name, value, options }) =>
                            cookieStore.set(name, value, {
                                ...options,
                                maxAge: options?.maxAge === 0 ? 0 : (options?.maxAge ?? 400 * 24 * 60 * 60),
                                sameSite: options?.sameSite || 'lax',
                                path: options?.path || '/',
                                secure: process.env.NODE_ENV === 'production',
                            })
                        )
                    } catch {
                        // The `setAll` method was called from a Server Component.
                        // This can be ignored if you have middleware refreshing
                        // user sessions.
                    }
                },
            },
        }
    )
}

/**
 * Creates a Supabase client with service role key that bypasses RLS
 * Use this ONLY for admin operations that need to bypass Row Level Security
 * @returns {import('@supabase/supabase-js').SupabaseClient}
 */
export function createServiceRoleClient() {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
        throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set in environment variables')
    }

    return createSupabaseClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.SUPABASE_SERVICE_ROLE_KEY,
        {
            auth: {
                autoRefreshToken: false,
                persistSession: false
            }
        }
    )
}
