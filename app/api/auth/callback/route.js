import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { getAdventurerAvatarUrl } from '@/utils/avatar'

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

function escapeHtmlAttribute(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
}

export async function GET(request) {
    const { searchParams, origin } = new URL(request.url)
    const code = searchParams.get('code')
    const token_hash = searchParams.get('token_hash')
    const type = searchParams.get('type')
    const oauthError = searchParams.get('error')
    const oauthErrorDesc = searchParams.get('error_description')
    const rawNext = (searchParams.get('next') || '').trim()
    const ref = (searchParams.get('ref') || '').trim()
    const returnToApp =
        searchParams.get('return_to_app') === 'true' ||
        rawNext === 'app' ||
        rawNext.includes('payment-redirect')
    const safeNext = sanitizeNext(rawNext)

    const redirectBase = origin
    const targetUrl = `${redirectBase}${safeNext}`

    if (oauthError && !code && !(token_hash && type)) {
        const loginUrl = new URL('/login', origin)
        const friendlyError =
            oauthError === 'access_denied'
                ? 'Google sign-in was cancelled.'
                : oauthErrorDesc || oauthError
        loginUrl.searchParams.set('error', friendlyError)
        if (safeNext !== '/') {
            loginUrl.searchParams.set('next', safeNext)
        }
        return NextResponse.redirect(loginUrl)
    }

    if (code || (token_hash && type)) {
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
                    async getAll() {
                        return cookieStore.getAll()
                    },
                    async setAll(cookiesToSet) {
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
                                // ignore set settings error on serverside
                            }
                        })
                    }
                }
            }
        )

        console.log('--- Auth Callback Diagnosing ---')
        console.log('Auth Code:', code ? 'present' : 'missing', 'Token Hash:', token_hash ? 'present' : 'missing')

        let sessionData = null
        let sessionError = null

        if (code) {
            const { data, error } = await supabase.auth.exchangeCodeForSession(code)
            sessionData = data
            sessionError = error
        } else if (token_hash && type) {
            const { data, error } = await supabase.auth.verifyOtp({ token_hash, type })
            sessionData = data
            sessionError = error
        }

        if (sessionError) {
            console.error('Auth verification error:', sessionError.message, 'Status:', sessionError.status)
            return NextResponse.redirect(`${origin}/auth/auth-code-error?error=${encodeURIComponent(sessionError.message)}&status=${sessionError.status}`)
        } else {
            console.log('Auth verification Success!')
        }

        if (sessionData?.session) {
            const user = sessionData.session.user

            if (user?.id) {
                const { data: profile } = await supabase
                    .from('profiles')
                    .select('id, banned, display_name, avatar_url, referred_by')
                    .eq('id', user.id)
                    .maybeSingle()

                if (profile?.banned) {
                    await supabase.auth.signOut()
                    const bannedResponse = NextResponse.redirect(`${origin}/login?error=banned`)
                    cookiesToApply.forEach(({ name, value, options }) => {
                        bannedResponse.cookies.set(name, value, options)
                    })
                    return bannedResponse
                }

                // Ensure OAuth users have display_name, avatar_url, and optional referral recorded
                try {
                    const { createServiceRoleClient } = await import('@/utils/supabase/server')
                    const adminSupabase = createServiceRoleClient()

                    const oauthName =
                        user.user_metadata?.full_name ||
                        user.user_metadata?.name ||
                        user.email?.split('@')[0] ||
                        null
                    const oauthAvatar =
                        user.user_metadata?.avatar_url ||
                        user.user_metadata?.picture ||
                        getAdventurerAvatarUrl(oauthName || user.email || user.id)

                    const profileUpdates = {}
                    if (profile && !profile.display_name && oauthName) {
                        profileUpdates.display_name = oauthName
                    }
                    if (profile && !profile.avatar_url && oauthAvatar) {
                        profileUpdates.avatar_url = oauthAvatar
                    }

                    const isValidReferral = ref && UUID_RE.test(ref) && ref !== user.id
                    if (profile && !profile.referred_by && isValidReferral) {
                        profileUpdates.referred_by = ref
                    }

                    if (Object.keys(profileUpdates).length > 0) {
                        await adminSupabase
                            .from('profiles')
                            .update(profileUpdates)
                            .eq('id', user.id)
                    }

                    if (isValidReferral && (!profile || !profile.referred_by)) {
                        const { data: existingRef } = await adminSupabase
                            .from('referrals_tracking')
                            .select('id')
                            .eq('referee_id', user.id)
                            .maybeSingle()

                        if (!existingRef) {
                            await adminSupabase
                                .from('referrals_tracking')
                                .insert({
                                    referrer_id: ref,
                                    referee_id: user.id,
                                    status: 'Pending',
                                })
                        }
                    }
                } catch (syncError) {
                    // Non-fatal: do not block login if profile sync/referral fails
                    console.error('[auth/callback] Profile sync failed:', syncError.message)
                }
            }

            // Short-Token Handoff: only pass the refresh_token to avoid URL length issues
            if (returnToApp) {
                const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL || origin).replace(/\/+$/, '')
                const { refresh_token } = sessionData.session

                const appRedirectParams = new URLSearchParams({
                    path: 'auth-tokens',
                    refresh_token,
                })
                if (safeNext !== '/') {
                    appRedirectParams.set('next', safeNext)
                }

                const appRedirectUrl = `${siteUrl}/api/payment-redirect?${appRedirectParams.toString()}`
                const newResponse = NextResponse.redirect(appRedirectUrl)
                cookiesToApply.forEach(({ name, value, options }) => {
                    newResponse.cookies.set(name, value, options)
                })
                return newResponse
            }

            // Normal web flow: Return HTML with client-side redirect to prevent cookie race condition
            const html = `
                <!DOCTYPE html>
                <html lang="en">
                <head>
                    <title>Redirecting...</title>
                    <meta name="viewport" content="width=device-width, initial-scale=1">
                    <meta http-equiv="refresh" content="0;url=${escapeHtmlAttribute(targetUrl)}">
                    <style>
                        body { 
                            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; 
                            display: flex; 
                            justify-content: center; 
                            align-items: center; 
                            min-height: 100vh; 
                            margin: 0; 
                            background-color: #f6f7f8; 
                        }
                        .container { 
                            text-align: center; 
                            padding: 24px;
                            background: white;
                            border-radius: 16px;
                            box-shadow: 0 4px 20px rgba(0, 0, 0, 0.05);
                            width: 320px;
                        }
                        .loader { 
                            border: 4px solid #f3f3f3; 
                            border-top: 4px solid #1daddd; 
                            border-radius: 50%; 
                            width: 48px; 
                            height: 48px; 
                            animation: spin 1s linear infinite; 
                            margin: 0 auto 24px; 
                        }
                        @keyframes spin { 
                            0% { transform: rotate(0deg); } 
                            100% { transform: rotate(360deg); } 
                        }
                        h2 {
                            margin: 0 0 12px;
                            color: #0e181b;
                            font-size: 20px;
                        }
                        p {
                            margin: 0;
                            color: #4f8596;
                            font-size: 15px;
                        }
                    </style>
                </head>
                <body>
                    <div class="container">
                        <div class="loader"></div>
                        <h2>Redirecting...</h2>
                        <p>Completing your login...</p>
                    </div>
                    <script>
                        // Prevent cookie race condition on mobile browsers by redirecting client-side
                        window.location.href = ${JSON.stringify(targetUrl)};
                    </script>
                </body>
                </html>
            `;

            const htmlResponse = new NextResponse(html, {
                status: 200,
                headers: {
                    'Content-Type': 'text/html; charset=utf-8',
                    'x-middleware-cache': 'no-cache',
                }
            });

            cookiesToApply.forEach(({ name, value, options }) => {
                htmlResponse.cookies.set(name, value, options)
            });

            return htmlResponse;
        } else {
            // For token verifications that confirm email without a full session object returned
            const fallbackResponse = NextResponse.redirect(targetUrl)
            cookiesToApply.forEach(({ name, value, options }) => {
                fallbackResponse.cookies.set(name, value, options)
            })
            return fallbackResponse
        }
    } else {
        return NextResponse.redirect(`${origin}/auth/auth-code-error?error=missing_code`)
    }
}
