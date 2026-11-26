import { NextResponse } from 'next/server.js';

let cachedAppCheck = null;

async function getFirebaseAppCheck() {
  if (cachedAppCheck) return cachedAppCheck;
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  let privateKey = process.env.FIREBASE_PRIVATE_KEY;
  if (!projectId || !clientEmail || !privateKey) return null;

  try {
    const admin = (await import('firebase-admin')).default || (await import('firebase-admin'));
    if (privateKey.includes('\\n')) {
      privateKey = privateKey.replace(/\\n/g, '\n');
    }
    if (!admin.apps.length) {
      admin.initializeApp({
        credential: admin.credential.cert({ projectId, clientEmail, privateKey }),
      });
    }
    if (typeof admin.appCheck === 'function') {
      cachedAppCheck = admin.appCheck();
      return cachedAppCheck;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Verifies Play Integrity / Firebase App Check tokens (`X-Firebase-AppCheck`) on sensitive routes
 * (auth, OTP, checkout, wallet). Behavior is controlled via `APP_CHECK_MODE`:
 * - `off` (default when unset in local/staging): skips verification unless token is provided
 * - `monitor`: logs missing/invalid tokens without rejecting requests
 * - `enforce`: rejects mobile/native requests missing a valid App Check token with 401
 */
export async function verifyAppCheck(request, { routeTag = 'api' } = {}) {
  const mode = (process.env.APP_CHECK_MODE || 'off').trim().toLowerCase();
  const token =
    request?.headers?.get?.('x-firebase-appcheck') ||
    request?.headers?.get?.('X-Firebase-AppCheck') ||
    null;

  if (mode === 'off' && !token) {
    return { ok: true, mode, skipped: true };
  }

  // Allow authenticated first-party browser origin when enforcing mobile App Check
  const origin = request?.headers?.get?.('origin') || '';
  const hasBearer = Boolean(request?.headers?.get?.('authorization')?.toLowerCase().startsWith('bearer '));
  const isFirstPartyWeb =
    !hasBearer &&
    (origin === 'https://www.kart.cx' || origin === 'https://kart.cx' || origin.startsWith('http://localhost:'));

  if (!token) {
    if (isFirstPartyWeb || mode !== 'enforce') {
      if (mode === 'monitor') {
        console.warn(`[AppCheck:${routeTag}] Missing X-Firebase-AppCheck header`);
      }
      return { ok: true, mode, missing: true };
    }

    return {
      ok: false,
      response: NextResponse.json(
        { error: 'App attestation required. Please update the Kart app and retry.' },
        { status: 401 }
      ),
    };
  }

  const appCheck = await getFirebaseAppCheck();
  if (!appCheck) {
    if (mode === 'enforce') {
      return {
        ok: false,
        response: NextResponse.json(
          { error: 'App attestation service temporarily unavailable.' },
          { status: 503 }
        ),
      };
    }
    return { ok: true, mode, unverified: true };
  }

  try {
    const claims = await appCheck.verifyToken(token);
    return { ok: true, mode, appId: claims?.appId || null };
  } catch (err) {
    console.warn(`[AppCheck:${routeTag}] Invalid App Check token:`, err?.message || err);
    if (mode === 'enforce') {
      return {
        ok: false,
        response: NextResponse.json(
          { error: 'Invalid app attestation token.' },
          { status: 401 }
        ),
      };
    }
    return { ok: true, mode, invalidTokenLogged: true };
  }
}
