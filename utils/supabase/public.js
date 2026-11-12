import { createClient as createSupabaseClient } from '@supabase/supabase-js'

/**
 * Anonymous Supabase client for public, cacheable server rendering.
 *
 * Unlike utils/supabase/server.js this client never touches `cookies()`, so a
 * page that only needs public data (products, ads, profiles, reviews) is not
 * forced into dynamic rendering. That keeps `revalidate = N` working: the HTML
 * is prerendered/ISR-cached at the edge and served almost instantly, while
 * per-user bits (wishlist, ownership) hydrate on the client.
 *
 * Always needed? No — use utils/supabase/server.js when the render genuinely
 * needs the signed-in user.
 */
export function createPublicClient() {
    return createSupabaseClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        {
            auth: {
                persistSession: false,
                autoRefreshToken: false,
                detectSessionInUrl: false,
            },
        }
    )
}
