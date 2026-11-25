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
        if (!targetUserId || !UUID_RE.test(targetUserId)) {
            return NextResponse.json({ error: 'Valid targetUserId is required.' }, { status: 400 })
        }

        const adminSupabase = createServiceRoleClient()
        const { error: deleteError } = await adminSupabase
            .from('user_blocks')
            .delete()
            .eq('blocker_id', user.id)
            .eq('blocked_id', targetUserId)

        if (deleteError) {
            console.error('[Users Unblock] Delete failed:', deleteError)
            return NextResponse.json({ error: 'Failed to unblock user.' }, { status: 500 })
        }

        return NextResponse.json({ ok: true, blocked: false }, { status: 200 })
    } catch (error) {
        console.error('[Users Unblock] Unexpected error:', error)
        return NextResponse.json({ error: 'Internal server error.' }, { status: 500 })
    }
}
