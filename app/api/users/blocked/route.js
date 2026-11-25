import { NextResponse } from 'next/server'
import { createClient, createServiceRoleClient } from '@/utils/supabase/server'

export async function GET(request) {
    try {
        const supabase = await createClient(request)
        const { data: { user } } = await supabase.auth.getUser()

        if (!user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }

        const adminSupabase = createServiceRoleClient()

        const { data: blockRows, error: blocksError } = await adminSupabase
            .from('user_blocks')
            .select('blocked_id, reason, created_at')
            .eq('blocker_id', user.id)
            .order('created_at', { ascending: false })

        if (blocksError) {
            console.error('[Users Blocked] Failed to fetch blocked list:', blocksError)
            return NextResponse.json({ error: 'Failed to load blocked users.' }, { status: 500 })
        }

        if (!blockRows || blockRows.length === 0) {
            return NextResponse.json({ blockedUserIds: [], users: [] }, { status: 200 })
        }

        const blockedUserIds = blockRows.map((row) => row.blocked_id)

        const { data: profiles, error: profilesError } = await adminSupabase
            .from('profiles')
            .select('id, display_name, full_name, username, avatar_url, campus, bio, is_verified, average_rating, total_reviews')
            .in('id', blockedUserIds)

        if (profilesError) {
            console.error('[Users Blocked] Failed to fetch blocked user profiles:', profilesError)
            return NextResponse.json({ error: 'Failed to load blocked user profiles.' }, { status: 500 })
        }

        const profileById = new Map((profiles || []).map((p) => [p.id, p]))
        const users = blockRows
            .map((row) => {
                const profile = profileById.get(row.blocked_id)
                if (!profile) return null
                return {
                    ...profile,
                    blocked_at: row.created_at,
                    block_reason: row.reason ?? null,
                }
            })
            .filter(Boolean)

        return NextResponse.json(
            {
                blockedUserIds,
                users,
            },
            { status: 200 }
        )
    } catch (error) {
        console.error('[Users Blocked] Unexpected error:', error)
        return NextResponse.json({ error: 'Internal server error.' }, { status: 500 })
    }
}
