import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'

/**
 * Any Supabase session cookie (including chunked `.0`/`.1` variants).
 * When this is absent we can skip the Supabase client entirely — anonymous
 * visitors (i.e. almost every first page view) then pay zero auth cost.
 */
const AUTH_COOKIE_RE = /^sb-.*-auth-token(\.\d+)?$/

function hasAuthCookie(request) {
  try {
    return request.cookies.getAll().some((cookie) => AUTH_COOKIE_RE.test(cookie.name))
  } catch {
    return true
  }
}

function nextWithRequestCookies(request) {
  return NextResponse.next({ request: { headers: request.headers } })
}

export async function middleware(request) {
  const url = new URL(request.url)
  const code = url.searchParams.get('code')

  // 1. Canonical Redirect: redirect naked domain to www in production
  if (process.env.NODE_ENV === 'production' && url.hostname === 'kart.cx') {
    const canonicalUrl = new URL(request.url)
    canonicalUrl.hostname = 'www.kart.cx'
    return NextResponse.redirect(canonicalUrl, 301)
  }

  // Self-healing: if we receive an auth code on a page other than the callback,
  // redirect to the callback route handler to exchange the code for a session.
  if (code && !url.pathname.startsWith('/api/auth/callback')) {
    const callbackUrl = new URL('/api/auth/callback', request.url)
    url.searchParams.forEach((value, key) => {
      callbackUrl.searchParams.set(key, value)
    })
    return NextResponse.redirect(callbackUrl)
  }

  // Fast path: no session cookie means there is nothing to refresh or verify.
  // Public pages (home, marketplace, product, marketing) render without any
  // Supabase round trip, which is the single biggest first-visit win.
  if (!hasAuthCookie(request)) {
    return nextWithRequestCookies(request)
  }

  let response = nextWithRequestCookies(request)

  let cookiesMutated = false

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
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesMutated = true
          cookiesToSet.forEach(({ name, value, options }) => request.cookies.set(name, value))
          response = nextWithRequestCookies(request)
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, {
              ...options,
              maxAge: options?.maxAge === 0 ? 0 : (options?.maxAge ?? 400 * 24 * 60 * 60),
              sameSite: options?.sameSite || 'lax',
              path: options?.path || '/',
              secure: process.env.NODE_ENV === 'production',
            })
          )
        },
      },
    }
  )

  // Refresh the user's session — this is the core purpose of the middleware.
  // getClaims() verifies the JWT locally against cached JWKS (asymmetric keys),
  // avoiding the per-request network call getUser() always makes.
  let userId = null
  try {
    const { data: claimsData } = await supabase.auth.getClaims()
    userId = claimsData?.claims?.sub || null
  } catch {
    const { data: { user } } = await supabase.auth.getUser()
    userId = user?.id || null
  }

  // Centralized Defense-in-Depth for Admin Routes
  const isAdminPath = url.pathname.startsWith('/api/admin') || url.pathname.startsWith('/dashboard/admin')
  if (isAdminPath) {
    if (!userId) {
      if (url.pathname.startsWith('/api/')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }
      return NextResponse.redirect(new URL('/login', request.url))
    }

    // Only admin routes pay for the extra profile lookup.
    const { data: profile } = await supabase
      .from('profiles')
      .select('is_admin')
      .eq('id', userId)
      .single()

    if (!profile?.is_admin) {
      if (url.pathname.startsWith('/api/')) {
        return NextResponse.json({ error: 'Forbidden: Admin access required' }, { status: 403 })
      }
      return NextResponse.redirect(new URL('/dashboard', request.url))
    }
  }

  // Let the CDN/browser reuse static/ISR HTML unless cookies actually rotated or this is an API/admin route.
  if (cookiesMutated || url.pathname.startsWith('/api/') || isAdminPath) {
    response.headers.set('x-middleware-cache', 'no-cache')
  }

  return response
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - images, icons, etc.
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
