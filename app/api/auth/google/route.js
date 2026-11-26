import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { enforceRateLimit } from '@/lib/rateLimit'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PKCE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43,128}$/
const MOBILE_OAUTH_COOKIE = 'kart_mobile_oauth'

function sanitizeNext(next) {
    if (
        next &&
        next.startsWith('/') &&
        !next.startsWith('//') &&
        !next.startsWith('/login') &&
        !next.startsWith('/signup') &&
        !next.startsWith('/auth/')
    ) {
        return next
    }
    return '/'
}

export async function GET(request) {
    const rl = await enforceRateLimit(request, 'auth')
    if (!rl.allowed) return rl.response

    const { searchParams, origin } = new URL(request.url)
    const safeNext = sanitizeNext((searchParams.get('next') || '').trim())
    const ref = (searchParams.get('ref') || '').trim()
    const returnToApp = searchParams.get('return_to_app') === 'true'
    const codeChallenge = (searchParams.get('code_challenge') || '').trim()
    const codeChallengeMethod = (searchParams.get('code_challenge_method') || '').trim()
    const mobileState = (searchParams.get('state') || '').trim()

    if (returnToApp) {
        if (codeChallengeMethod && codeChallengeMethod !== 'S256') {
            return NextResponse.json(
                { error: 'Unsupported code_challenge_method. Only S256 is supported.' },
                { status: 400 }
            )
        }
        if (codeChallenge && !PKCE_CHALLENGE_RE.test(codeChallenge)) {
            return NextResponse.json(
                { error: 'Invalid code_challenge format. Expected base64url-encoded SHA-256 hash.' },
                { status: 400 }
            )
        }
        if (mobileState && mobileState.length > 512) {
            return NextResponse.json(
                { error: 'state parameter exceeds maximum length.' },
                { status: 400 }
            )
        }
    }

    const callbackUrl = new URL('/api/auth/callback', origin)
    if (safeNext !== '/') {
        callbackUrl.searchParams.set('next', safeNext)
    }
    if (ref && UUID_RE.test(ref)) {
        callbackUrl.searchParams.set('ref', ref)
    }
    if (returnToApp) {
        callbackUrl.searchParams.set('return_to_app', 'true')
        if (codeChallenge) {
            callbackUrl.searchParams.set('mobile_challenge', codeChallenge)
        }
        if (mobileState) {
            callbackUrl.searchParams.set('mobile_state', mobileState)
        }
    }

    const cookieStore = await cookies()
    const cookiesToApply = []

    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        {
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
                    cookiesToSet.forEach(({ name, value, options }) => {
                        const secureOptions = {
                            ...options,
                            maxAge: options?.maxAge === 0 ? 0 : (options?.maxAge ?? 400 * 24 * 60 * 60),
                            sameSite: options?.sameSite || 'lax',
                            path: options?.path || '/',
                            secure: process.env.NODE_ENV === 'production',
                        }
                        cookiesToApply.push({ name, value, options: secureOptions })
                        try {
                            cookieStore.set(name, value, secureOptions)
                        } catch {
                            // Cookie will still be attached directly to the redirect response
                        }
                    })
                },
            },
        }
    )

    const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
            redirectTo: callbackUrl.toString(),
            queryParams: {
                prompt: 'select_account',
            },
        },
    })

    if (error || !data?.url) {
        const loginUrl = new URL('/login', origin)
        loginUrl.searchParams.set(
            'error',
            error?.message || 'Unable to start Google sign-in. Please try again.'
        )
        if (safeNext !== '/') {
            loginUrl.searchParams.set('next', safeNext)
        }
        return NextResponse.redirect(loginUrl)
    }

    const response = NextResponse.redirect(data.url)
    cookiesToApply.forEach(({ name, value, options }) => {
        response.cookies.set(name, value, options)
    })

    if (returnToApp) {
        response.cookies.set(
            MOBILE_OAUTH_COOKIE,
            JSON.stringify({
                return_to_app: true,
                code_challenge: codeChallenge || null,
                code_challenge_method: 'S256',
                state: mobileState || null,
            }),
            {
                httpOnly: true,
                sameSite: 'lax',
                path: '/api/auth/callback',
                secure: process.env.NODE_ENV === 'production',
                maxAge: 10 * 60, // 10 minutes to complete Google OAuth
            }
        )
    }

    response.headers.set('Cache-Control', 'no-store')
    return response
}
