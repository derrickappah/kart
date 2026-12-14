import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import { createResilientFetch } from './utils/supabase/fetch'

const timedMiddlewareFetch = createResilientFetch({ timeoutMs: 4000, retryGetOnce: false })

const AUTH_COOKIE_RE = /^sb-.*-auth-token(\.\d+)?$/

const CLIENT_SHELL_AND_PUBLIC_PATHS = new Set([
  '/',
  '/about',
  '/auth/auth-code-error',
  '/auth/success',
  '/banned',
  '/dashboard',
  '/dashboard/messages',
  '/dashboard/notifications',
  '/dashboard/orders',
  '/dashboard/seller',
  '/dashboard/seller/analytics',
  '/dashboard/seller/create',
  '/dashboard/seller/create/success',
  '/dashboard/seller/listings',
  '/dashboard/seller/listings/promote/success',
  '/dashboard/seller/orders',
  '/dashboard/seller/promotions',
  '/dashboard/seller/verify',
  '/dashboard/settings',
  '/dashboard/wallet',
  '/dashboard/wishlist',
  '/delete-account',
  '/faq',
  '/forgot-password',
  '/guide/ios-install',
  '/install/ios',
  '/login',
  '/marketplace',
  '/marketplace/categories',
  '/notifications',
  '/privacy',
  '/profile',
  '/reset-password',
  '/return-policy',
  '/safety',
  '/signup',
  '/subscriptions',
  '/subscriptions/success',
  '/terms',
  '/api/feed/google.xml',
  '/api/marketplace/products',
  '/api/home',
  '/api/campuses',
  '/api/platform/settings',
])

const PUBLIC_PRODUCT_PATH_RE = /^\/marketplace\/[^/]+$/
const PUBLIC_PROFILE_PATH_RE = /^\/profile\/(?!edit(?:\/|$))[^/]+$/
const PUBLIC_API_PREFIX_RE = /^\/api\/(profiles\/[^/]+|products\/[^/]+\/increment-(?:views|shares)|ads\/track|paystack\/public-key)$/

function shouldSkipMiddlewareAuth(request, url) {
  const pathname = url.pathname
  if (pathname.startsWith('/api/admin') || pathname.startsWith('/dashboard/admin')) {
    return false
  }
  const isPrefetch =
    request.headers.get('next-router-prefetch') === '1' ||
    request.headers.get('purpose') === 'prefetch'
  if (isPrefetch) {
    return true
  }
  if (CLIENT_SHELL_AND_PUBLIC_PATHS.has(pathname)) {
    return true
  }
  if (PUBLIC_PRODUCT_PATH_RE.test(pathname) || PUBLIC_PROFILE_PATH_RE.test(pathname) || PUBLIC_API_PREFIX_RE.test(pathname)) {
    return true
  }
  return false
}

function hasAuthCookie(request) {
  try {
    return request.cookies.getAll().some((cookie) => AUTH_COOKIE_RE.test(cookie.name))
  } catch {
    return true
  }
}

function nextWithRequestCookies(request, requestId) {
  const headers = new Headers(request.headers)
  if (!headers.get('x-request-id')) {
    headers.set('x-request-id', requestId)
  }
  const res = NextResponse.next({ request: { headers } })
  res.headers.set('x-request-id', requestId)
  return res
}

export async function middleware(request) {
  const url = new URL(request.url)
  const code = url.searchParams.get('code')
  const requestId = request.headers.get('x-request-id') || crypto.randomUUID()

  if (
    process.env.NODE_ENV === 'production' &&
    url.hostname === 'kart.cx' &&
    url.pathname !== '/api/paystack/webhook'
  ) {
    const canonicalUrl = new URL(request.url)
    canonicalUrl.hostname = 'www.kart.cx'
    const status = request.method === 'GET' || request.method === 'HEAD' ? 301 : 308
    return NextResponse.redirect(canonicalUrl, status)
  }

  if (code && !url.pathname.startsWith('/api/auth/callback')) {
    const callbackUrl = new URL('/api/auth/callback', request.url)
    url.searchParams.forEach((value, key) => {
      callbackUrl.searchParams.set(key, value)
    })
    return NextResponse.redirect(callbackUrl)
  }

  if (!hasAuthCookie(request) || shouldSkipMiddlewareAuth(request, url)) {
    return nextWithRequestCookies(request, requestId)
  }

  let response = nextWithRequestCookies(request, requestId)
  let cookiesMutated = false

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      global: {
        fetch: timedMiddlewareFetch,
      },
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
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          response = nextWithRequestCookies(request, requestId)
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

  let userId = null
  try {
    const { data: claimsData } = await supabase.auth.getClaims()
    userId = claimsData?.claims?.sub || null
  } catch {
    const { data: { user } } = await supabase.auth.getUser()
    userId = user?.id || null
  }

  const isAdminPath = url.pathname.startsWith('/api/admin') || url.pathname.startsWith('/dashboard/admin')
  if (isAdminPath) {
    if (!userId) {
      if (url.pathname.startsWith('/api/')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }
      return NextResponse.redirect(new URL('/login', request.url))
    }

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

  if (cookiesMutated || url.pathname.startsWith('/api/') || isAdminPath) {
    response.headers.set('x-middleware-cache', 'no-cache')
  }

  return response
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
