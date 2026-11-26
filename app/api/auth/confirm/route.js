import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rateLimit';

function sanitizeNext(next) {
  if (
    next &&
    typeof next === 'string' &&
    next.startsWith('/') &&
    !next.startsWith('//') &&
    !next.startsWith('/\\') &&
    !/[\r\n]/.test(next)
  ) {
    return next;
  }
  return '/';
}

export async function GET(request) {
  const rl = await enforceRateLimit(request, 'auth');
  if (!rl.allowed) return rl.response;

  const { searchParams } = new URL(request.url);
  const token_hash = searchParams.get('token_hash');
  const type = searchParams.get('type');
  const code = searchParams.get('code');
  const safeNext = sanitizeNext(searchParams.get('next') ?? '/');

  const redirectTo = new URL(safeNext, request.url);
  const response = NextResponse.redirect(redirectTo);
  response.headers.set('Cache-Control', 'no-store');

  if ((token_hash && type) || code) {
    const cookieStore = await cookies();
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
            return cookieStore.getAll();
          },
          setAll(cookiesToSet) {
            try {
              cookiesToSet.forEach(({ name, value, options }) => {
                const secureOptions = {
                  ...options,
                  maxAge: options?.maxAge === 0 ? 0 : (options?.maxAge ?? 400 * 24 * 60 * 60),
                  sameSite: options?.sameSite || 'lax',
                  path: options?.path || '/',
                  secure: process.env.NODE_ENV === 'production',
                };
                cookieStore.set(name, value, secureOptions);
                response.cookies.set(name, value, secureOptions);
              });
            } catch {
              // ignore cookie write errors in read-only contexts
            }
          },
        },
      }
    );

    let authError = null;
    if (token_hash && type) {
      const { error } = await supabase.auth.verifyOtp({ type, token_hash });
      authError = error;
    } else if (code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      authError = error;
    }

    if (!authError) {
      return response;
    }

    const errorRedirect = new URL('/auth/auth-code-error', request.url);
    errorRedirect.searchParams.set('error', authError.message);
    errorRedirect.searchParams.set('status', String(authError.status || '400'));
    return NextResponse.redirect(errorRedirect);
  }

  const errorRedirect = new URL('/auth/auth-code-error', request.url);
  errorRedirect.searchParams.set('error', 'Missing verification parameters (token_hash or code)');
  return NextResponse.redirect(errorRedirect);
}
