import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { createResilientFetch } from './fetch'

const timedPublicFetch = createResilientFetch({ timeoutMs: 5000, retryGetOnce: true })

/**
 * Anonymous Supabase client for public, cacheable server rendering.
 */
export function createPublicClient() {
    return createSupabaseClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        {
            global: {
                fetch: timedPublicFetch,
            },
            auth: {
                persistSession: false,
                autoRefreshToken: false,
                detectSessionInUrl: false,
            },
        }
    )
}

/**
 * Read-replica Supabase client for search, public feeds, profiles, and catalog reads.
 * Falls back transparently to primary REST URL if SUPABASE_READ_REPLICA_URL is unset.
 */
export function createReadReplicaClient() {
    const replicaUrl = process.env.SUPABASE_READ_REPLICA_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
    return createSupabaseClient(
        replicaUrl,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        {
            global: {
                fetch: timedPublicFetch,
            },
            auth: {
                persistSession: false,
                autoRefreshToken: false,
                detectSessionInUrl: false,
            },
        }
    )
}
