import crypto from 'crypto'
import { NextResponse } from 'next/server'
import { createServiceRoleClient } from '@/utils/supabase/server'
import { enforceRateLimit } from '@/lib/rateLimit'

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' }

function constantTimeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false
    const bufA = Buffer.from(a, 'utf8')
    const bufB = Buffer.from(b, 'utf8')
    if (bufA.length !== bufB.length) return false
    return crypto.timingSafeEqual(bufA, bufB)
}

export async function POST(request) {
    try {
        const rl = await enforceRateLimit(request, 'auth')
        if (!rl.allowed) return rl.response

        let body
        try {
            body = await request.json()
        } catch {
            return NextResponse.json(
                { error: 'Invalid JSON request body.' },
                { status: 400, headers: NO_STORE_HEADERS }
            )
        }

        const code = typeof body?.code === 'string' ? body.code.trim() : ''
        const codeVerifier = typeof body?.code_verifier === 'string' ? body.code_verifier.trim() : ''

        if (!code || code.length > 256) {
            return NextResponse.json(
                { error: 'Authorization code is required.' },
                { status: 400, headers: NO_STORE_HEADERS }
            )
        }

        if (!codeVerifier || codeVerifier.length < 16 || codeVerifier.length > 256) {
            return NextResponse.json(
                { error: 'A valid PKCE code_verifier is required.' },
                { status: 400, headers: NO_STORE_HEADERS }
            )
        }

        const adminSupabase = createServiceRoleClient()
        const codeHash = crypto.createHash('sha256').update(code).digest('hex')

        const { data: authRecord, error: fetchError } = await adminSupabase
            .from('mobile_auth_codes')
            .select('id, code_challenge, access_token, refresh_token, user_id, user_email, expires_at, used_at')
            .eq('code_hash', codeHash)
            .maybeSingle()

        if (fetchError) {
            console.error('[Mobile Auth Exchange] DB lookup failed:', fetchError)
            return NextResponse.json(
                { error: 'Failed to verify authorization code.' },
                { status: 500, headers: NO_STORE_HEADERS }
            )
        }

        if (!authRecord) {
            return NextResponse.json(
                { error: 'Invalid or expired authorization code.' },
                { status: 401, headers: NO_STORE_HEADERS }
            )
        }

        if (authRecord.used_at) {
            return NextResponse.json(
                { error: 'Authorization code has already been used.' },
                { status: 401, headers: NO_STORE_HEADERS }
            )
        }

        const nowMs = Date.now()
        if (new Date(authRecord.expires_at).getTime() <= nowMs) {
            return NextResponse.json(
                { error: 'Authorization code has expired.' },
                { status: 401, headers: NO_STORE_HEADERS }
            )
        }

        if (!authRecord.code_challenge) {
            return NextResponse.json(
                { error: 'Authorization code is missing PKCE challenge.' },
                { status: 400, headers: NO_STORE_HEADERS }
            )
        }

        const computedChallenge = crypto
            .createHash('sha256')
            .update(codeVerifier)
            .digest('base64url')

        if (!constantTimeEqual(computedChallenge, authRecord.code_challenge)) {
            return NextResponse.json(
                { error: 'Invalid code_verifier.' },
                { status: 401, headers: NO_STORE_HEADERS }
            )
        }

        if (!authRecord.access_token || !authRecord.refresh_token) {
            return NextResponse.json(
                { error: 'Authorization code session tokens are unavailable.' },
                { status: 401, headers: NO_STORE_HEADERS }
            )
        }

        // Atomically mark the code as used and scrub stored tokens to prevent replay
        const nowIso = new Date(nowMs).toISOString()
        const { data: consumed, error: consumeError } = await adminSupabase
            .from('mobile_auth_codes')
            .update({
                used_at: nowIso,
                access_token: null,
                refresh_token: null,
            })
            .eq('id', authRecord.id)
            .is('used_at', null)
            .gt('expires_at', nowIso)
            .select('id')
            .maybeSingle()

        if (consumeError) {
            console.error('[Mobile Auth Exchange] Failed to consume auth code:', consumeError)
            return NextResponse.json(
                { error: 'Failed to finalize authorization code exchange.' },
                { status: 500, headers: NO_STORE_HEADERS }
            )
        }

        if (!consumed) {
            return NextResponse.json(
                { error: 'Authorization code has already been used or expired.' },
                { status: 401, headers: NO_STORE_HEADERS }
            )
        }

        // Resolve user email (prefer stored user_email, fallback to profiles or auth admin)
        let email = authRecord.user_email || null
        if (!email) {
            const { data: profile } = await adminSupabase
                .from('profiles')
                .select('email')
                .eq('id', authRecord.user_id)
                .maybeSingle()
            email = profile?.email || null
        }
        if (!email) {
            try {
                const { data: authUserData } = await adminSupabase.auth.admin.getUserById(authRecord.user_id)
                email = authUserData?.user?.email || null
            } catch {
                // Non-fatal fallback
            }
        }

        return NextResponse.json(
            {
                access_token: authRecord.access_token,
                refresh_token: authRecord.refresh_token,
                user: {
                    id: authRecord.user_id,
                    email,
                },
            },
            { status: 200, headers: NO_STORE_HEADERS }
        )
    } catch (error) {
        console.error('[Mobile Auth Exchange] Unexpected error:', error)
        return NextResponse.json(
            { error: 'Internal server error.' },
            { status: 500, headers: NO_STORE_HEADERS }
        )
    }
}
