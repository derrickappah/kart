import { getAdventurerAvatarUrl } from '@/utils/avatar'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Ensures a `public.profiles` row exists for an authenticated user, populating
 * missing name/avatar fields from OAuth or user metadata and recording an
 * optional referral when valid.
 *
 * Returns `{ banned: boolean }`.
 */
export async function ensureUserProfile({ user, supabase, referredBy = '' }) {
    if (!user?.id) {
        return { banned: false }
    }

    let adminSupabase = null
    try {
        const { createServiceRoleClient } = await import('@/utils/supabase/server')
        adminSupabase = createServiceRoleClient()
    } catch {
        // Fall back to the caller's authenticated client if service role is unavailable
    }

    const db = adminSupabase || supabase

    const { data: profile, error: fetchError } = await db
        .from('profiles')
        .select('id, banned, email, full_name, display_name, avatar_url, referred_by')
        .eq('id', user.id)
        .maybeSingle()

    if (fetchError) {
        console.error('[ensureUserProfile] Failed to fetch profile:', fetchError.message)
    }

    if (profile?.banned) {
        return { banned: true }
    }

    const oauthName =
        user.user_metadata?.full_name ||
        user.user_metadata?.name ||
        user.email?.split('@')[0] ||
        'User'

    const oauthAvatar =
        user.user_metadata?.avatar_url ||
        user.user_metadata?.picture ||
        getAdventurerAvatarUrl(oauthName || user.email || user.id)

    const cleanRef = String(referredBy || '').trim()
    const isValidReferral = Boolean(cleanRef && UUID_RE.test(cleanRef) && cleanRef !== user.id)

    try {
        if (!profile) {
            const newProfile = {
                id: user.id,
                email: user.email || null,
                full_name: oauthName,
                display_name: oauthName,
                avatar_url: oauthAvatar,
            }
            if (isValidReferral) {
                newProfile.referred_by = cleanRef
            }

            const { error: upsertError } = await db
                .from('profiles')
                .upsert(newProfile, { onConflict: 'id' })

            if (upsertError) {
                console.error('[ensureUserProfile] Failed to create profile:', upsertError.message)
            }
        } else {
            const profileUpdates = {}
            if (!profile.email && user.email) {
                profileUpdates.email = user.email
            }
            if (!profile.full_name && oauthName) {
                profileUpdates.full_name = oauthName
            }
            if (!profile.display_name && oauthName) {
                profileUpdates.display_name = oauthName
            }
            if (!profile.avatar_url && oauthAvatar) {
                profileUpdates.avatar_url = oauthAvatar
            }
            if (!profile.referred_by && isValidReferral) {
                profileUpdates.referred_by = cleanRef
            }

            if (Object.keys(profileUpdates).length > 0) {
                const { error: updateError } = await db
                    .from('profiles')
                    .update(profileUpdates)
                    .eq('id', user.id)

                if (updateError) {
                    console.error('[ensureUserProfile] Failed to update profile:', updateError.message)
                }
            }
        }

        if (isValidReferral && (!profile || !profile.referred_by)) {
            const { data: existingRef } = await db
                .from('referrals_tracking')
                .select('id')
                .eq('referee_id', user.id)
                .maybeSingle()

            if (!existingRef) {
                const { error: refError } = await db
                    .from('referrals_tracking')
                    .insert({
                        referrer_id: cleanRef,
                        referee_id: user.id,
                        status: 'Pending',
                    })

                if (refError) {
                    console.error('[ensureUserProfile] Referral tracking insert failed:', refError.message)
                }
            }
        }
    } catch (err) {
        console.error('[ensureUserProfile] Unexpected error:', err.message)
    }

    return { banned: false }
}
