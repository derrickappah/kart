import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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
    const { searchParams, origin } = new URL(request.url)
    const safeNext = sanitizeNext((searchParams.get('next') || '').trim())
    const ref = (searchParams.get('ref') || '').trim()
    const returnToApp = searchParams.get('return_to_app') === 'true'

    const callbackUrl = new URL('/api/auth/callback', origin)
    if (safeNext !== '/') {
        callbackUrl.searchParams.set('next', safeNext)
    }
    if (ref && UUID_RE.test(ref)) {
        callbackUrl.searchParams.set('ref', ref)
    }
    if (returnToApp) {
        callbackUrl.searchParams.set('return_to_app', 'true')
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

    return response
}
