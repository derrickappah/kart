import { NextResponse } from 'next/server'
import { createClient, createServiceRoleClient } from '@/utils/supabase/server'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request) {
    try {
        const supabase = await createClient(request)
        const { data: { user } } = await supabase.auth.getUser()

        if (!user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }

        let body
        try {
            body = await request.json()
        } catch {
            return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
        }

        const targetUserId = typeof body?.targetUserId === 'string' ? body.targetUserId.trim() : ''
        const rawReason = typeof body?.reason === 'string' ? body.reason.trim() : ''
        const reason = rawReason ? rawReason.slice(0, 500) : null

        if (!targetUserId || !UUID_RE.test(targetUserId)) {
            return NextResponse.json({ error: 'Valid targetUserId is required.' }, { status: 400 })
        }

        if (targetUserId === user.id) {
            return NextResponse.json({ error: 'You cannot block yourself.' }, { status: 400 })
        }

        const adminSupabase = createServiceRoleClient()

        // Ensure target profile exists
        const { data: targetProfile, error: profileError } = await adminSupabase
            .from('profiles')
            .select('id')
            .eq('id', targetUserId)
            .maybeSingle()

        if (profileError) {
            console.error('[Users Block] Target profile lookup failed:', profileError)
            return NextResponse.json({ error: 'Failed to verify target user.' }, { status: 500 })
        }

        if (!targetProfile) {
            return NextResponse.json({ error: 'Target user not found.' }, { status: 404 })
        }

        // Upsert block row
        const { error: upsertError } = await adminSupabase
            .from('user_blocks')
            .upsert(
                {
                    blocker_id: user.id,
                    blocked_id: targetUserId,
                    reason,
                },
                {
                    onConflict: 'blocker_id,blocked_id',
                }
            )

        if (upsertError) {
            console.error('[Users Block] Upsert failed:', upsertError)
            return NextResponse.json({ error: 'Failed to block user.' }, { status: 500 })
        }

        // Remove any mutual follow relationships between the two users
        const { error: unfollowError } = await adminSupabase
            .from('follows')
            .delete()
            .or(
                `and(follower_id.eq.${user.id},following_id.eq.${targetUserId}),and(follower_id.eq.${targetUserId},following_id.eq.${user.id})`
            )

        if (unfollowError) {
            console.error('[Users Block] Failed to remove mutual follows:', unfollowError)
            return NextResponse.json({ error: 'User blocked, but failed to clean up follows.' }, { status: 500 })
        }

        return NextResponse.json({ ok: true, blocked: true }, { status: 200 })
    } catch (error) {
        console.error('[Users Block] Unexpected error:', error)
        return NextResponse.json({ error: 'Internal server error.' }, { status: 500 })
    }
}
