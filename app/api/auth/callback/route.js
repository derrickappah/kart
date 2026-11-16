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
            const safeTargetAttr = escapeHtmlAttribute(targetUrl);
            const html = `
                <!DOCTYPE html>
                <html lang="en">
                <head>
                    <title>Signing in to Kart...</title>
                    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
                    <meta name="color-scheme" content="light dark">
                    <meta http-equiv="refresh" content="0;url=${safeTargetAttr}">
                    <style>
                        :root {
                            --bg: #ffffff;
                            --bg-desktop: #f6f8fa;
                            --card-bg: #ffffff;
                            --card-border: rgba(17, 24, 39, 0.06);
                            --card-shadow: 0 20px 50px -12px rgba(17, 24, 39, 0.08);
                            --text-primary: #111827;
                            --text-secondary: #6b7280;
                            --primary: #1daddd;
                            --primary-light: #34bcff;
                            --primary-soft: rgba(29, 173, 221, 0.10);
                            --track: #edf2f7;
                            --pill-bg: rgba(16, 185, 129, 0.10);
                            --pill-text: #059669;
                            --pill-dot: #10b981;
                        }
                        @media (prefers-color-scheme: dark) {
                            :root {
                                --bg: #242428;
                                --bg-desktop: #1b1b1f;
                                --card-bg: #2d2d32;
                                --card-border: rgba(255, 255, 255, 0.08);
                                --card-shadow: 0 24px 56px -12px rgba(0, 0, 0, 0.45);
                                --text-primary: #ffffff;
                                --text-secondary: #9ca3af;
                                --primary-soft: rgba(29, 173, 221, 0.15);
                                --track: rgba(255, 255, 255, 0.09);
                                --pill-bg: rgba(16, 185, 129, 0.16);
                                --pill-text: #34d399;
                                --pill-dot: #34d399;
                            }
                        }
                        * {
                            box-sizing: border-box;
                            margin: 0;
                            padding: 0;
                        }
                        body {
                            font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
                            -webkit-font-smoothing: antialiased;
                            background-color: var(--bg);
                            background-image: radial-gradient(520px circle at 50% 24%, rgba(29, 173, 221, 0.09), transparent 70%);
                            color: var(--text-primary);
                            min-height: 100dvh;
                            display: flex;
                            flex-direction: column;
                            align-items: center;
                            justify-content: center;
                            padding: 24px;
                        }
                        .shell {
                            width: 100%;
                            max-width: 360px;
                            display: flex;
                            flex-direction: column;
                            align-items: center;
                            text-align: center;
                            padding: 32px 24px;
                        }
                        @media (min-width: 640px) {
                            body {
                                background-color: var(--bg-desktop);
                            }
                            .shell {
                                max-width: 400px;
                                background: var(--card-bg);
                                border: 1px solid var(--card-border);
                                border-radius: 24px;
                                box-shadow: var(--card-shadow);
                                padding: 40px 32px;
                            }
                        }
                        .logo {
                            height: 36px;
                            width: auto;
                            object-fit: contain;
                            margin-bottom: 32px;
                        }
                        .medallion {
                            position: relative;
                            width: 84px;
                            height: 84px;
                            display: flex;
                            align-items: center;
                            justify-content: center;
                            margin-bottom: 24px;
                        }
                        .medallion-glow {
                            position: absolute;
                            inset: 8px;
                            border-radius: 50%;
                            background: var(--primary-soft);
                            animation: pulseSoft 2.2s ease-in-out infinite;
                        }
                        .ring-svg {
                            position: absolute;
                            inset: 0;
                            width: 84px;
                            height: 84px;
                            transform: rotate(-90deg);
                            animation: spinSlow 1.15s cubic-bezier(0.55, 0.18, 0.45, 0.82) infinite;
                        }
                        .ring-track {
                            fill: none;
                            stroke: var(--track);
                            stroke-width: 4.5;
                        }
                        .ring-arc {
                            fill: none;
                            stroke: url(#kartArcGrad);
                            stroke-width: 4.5;
                            stroke-linecap: round;
                            stroke-dasharray: 78 160;
                        }
                        .center-icon {
                            position: relative;
                            z-index: 1;
                            width: 30px;
                            height: 30px;
                            color: var(--primary);
                        }
                        .status-pill {
                            display: inline-flex;
                            align-items: center;
                            gap: 6px;
                            padding: 6px 12px;
                            border-radius: 999px;
                            background: var(--pill-bg);
                            color: var(--pill-text);
                            font-size: 12px;
                            font-weight: 600;
                            letter-spacing: 0.01em;
                            margin-bottom: 16px;
                        }
                        .status-dot {
                            width: 6px;
                            height: 6px;
                            border-radius: 50%;
                            background: var(--pill-dot);
                            box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.18);
                        }
                        h1 {
                            font-size: 22px;
                            font-weight: 700;
                            letter-spacing: -0.02em;
                            line-height: 1.25;
                            color: var(--text-primary);
                            margin-bottom: 8px;
                        }
                        p {
                            font-size: 15px;
                            line-height: 1.5;
                            color: var(--text-secondary);
                            max-width: 260px;
                            margin-bottom: 24px;
                        }
                        .progress-track {
                            width: 168px;
                            height: 4px;
                            border-radius: 999px;
                            background: var(--track);
                            overflow: hidden;
                            position: relative;
                        }
                        .progress-bar {
                            position: absolute;
                            top: 0;
                            left: 0;
                            height: 100%;
                            width: 48%;
                            border-radius: 999px;
                            background: linear-gradient(90deg, var(--primary), var(--primary-light));
                            animation: glide 1.4s ease-in-out infinite;
                        }
                        .fallback-wrap {
                            margin-top: 32px;
                            opacity: 0;
                            pointer-events: none;
                            animation: fadeInDelayed 0.35s ease 2.4s forwards;
                        }
                        .fallback-btn {
                            display: inline-flex;
                            align-items: center;
                            justify-content: center;
                            gap: 6px;
                            min-height: 44px;
                            padding: 0 22px;
                            border-radius: 12px;
                            background: var(--primary);
                            color: #ffffff;
                            font-size: 14px;
                            font-weight: 700;
                            text-decoration: none;
                            box-shadow: 0 6px 18px -4px rgba(29, 173, 221, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.22);
                            transition: transform 0.15s ease, opacity 0.15s ease;
                        }
                        .fallback-btn:active {
                            transform: scale(0.97);
                        }
                        @keyframes spinSlow {
                            to { transform: rotate(270deg); }
                        }
                        @keyframes pulseSoft {
                            0%, 100% { transform: scale(0.94); opacity: 0.75; }
                            50% { transform: scale(1.06); opacity: 1; }
                        }
                        @keyframes glide {
                            0% { transform: translateX(-40%); }
                            50% { transform: translateX(130%); }
                            100% { transform: translateX(-40%); }
                        }
                        @keyframes fadeInDelayed {
                            to { opacity: 1; pointer-events: auto; }
                        }
                    </style>
                </head>
                <body>
                    <main class="shell" role="status" aria-live="polite">
                        <img src="/logo.png" alt="Kart" class="logo" onerror="this.style.display='none'" />

                        <div class="medallion" aria-hidden="true">
                            <div class="medallion-glow"></div>
                            <svg class="ring-svg" viewBox="0 0 84 84">
                                <defs>
                                    <linearGradient id="kartArcGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                                        <stop offset="0%" stop-color="#1daddd" />
                                        <stop offset="100%" stop-color="#34bcff" />
                                    </linearGradient>
                                </defs>
                                <circle class="ring-track" cx="42" cy="42" r="36" />
                                <circle class="ring-arc" cx="42" cy="42" r="36" />
                            </svg>
                            <svg class="center-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                                <path d="m9 12 2 2 4-4" />
                            </svg>
                        </div>

                        <div class="status-pill">
                            <span class="status-dot" aria-hidden="true"></span>
                            <span>Account verified</span>
                        </div>

                        <h1>Completing sign-in</h1>
                        <p>Just a moment while we prepare your Kart session...</p>

                        <div class="progress-track" aria-hidden="true">
                            <div class="progress-bar"></div>
                        </div>

                        <div class="fallback-wrap">
                            <a href="${safeTargetAttr}" class="fallback-btn">
                                Continue to Kart
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                    <path d="M5 12h14" />
                                    <path d="m12 5 7 7-7 7" />
                                </svg>
                            </a>
                        </div>
                    </main>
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
