import crypto from 'crypto';
import { NextResponse } from 'next/server.js';
import redis from './redis.js';

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function extractIdempotencyKey(request) {
  if (!request?.headers?.get) return null;
  const key =
    request.headers.get('idempotency-key') ||
    request.headers.get('x-idempotency-key') ||
    null;
  if (!key || typeof key !== 'string') return null;
  const trimmed = key.trim();
  if (!trimmed || trimmed.length > 200) return null;
  return trimmed;
}

/**
 * Enforces strict idempotency across Checkout, Wallet Deposits, Withdrawals,
 * Promotions, and Subscriptions using Redis distributed lock + Postgres idempotency_keys.
 */
export async function withIdempotency({
  request,
  adminSupabase,
  scope,
  userId = null,
  payload = {},
  handler,
}) {
  const rawKey = extractIdempotencyKey(request);
  if (!rawKey) {
    return handler();
  }

  const keyHash = sha256(`${scope}:${userId || 'anon'}:${rawKey}`);
  const requestHash = sha256(JSON.stringify(payload || {}));
  const lockKey = `lock:idem:${keyHash}`;
  let lockToken = null;

  if (redis) {
    lockToken = crypto.randomUUID();
    try {
      const acquired = await redis.set(lockKey, lockToken, { nx: true, ex: 30 });
      if (acquired !== 'OK') {
        return NextResponse.json(
          { error: 'Duplicate request is currently in progress. Please wait.' },
          { status: 409, headers: { 'Retry-After': '2' } }
        );
      }
    } catch {
      lockToken = null;
    }
  }

  const release = async () => {
    if (redis && lockToken) {
      try {
        const cur = await redis.get(lockKey);
        if (cur === lockToken) await redis.del(lockKey);
      } catch {
        // expire naturally
      }
    }
  };

  try {
    if (adminSupabase) {
      const { data: existing } = await adminSupabase
        .from('idempotency_keys')
        .select('status, request_hash, response_status, response_body, expires_at')
        .eq('key_hash', keyHash)
        .maybeSingle();

      if (existing) {
        if (existing.request_hash !== requestHash) {
          return NextResponse.json(
            { error: 'Idempotency-Key reuse with different request payload is not allowed.' },
            { status: 409 }
          );
        }

        if (existing.status === 'completed' && existing.response_body) {
          return NextResponse.json(existing.response_body, {
            status: existing.response_status || 200,
            headers: { 'Idempotency-Replayed': 'true' },
          });
        }

        if (existing.status === 'in_progress') {
          return NextResponse.json(
            { error: 'Duplicate request is currently being processed.' },
            { status: 409, headers: { 'Retry-After': '2' } }
          );
        }
      }

      await adminSupabase.from('idempotency_keys').upsert({
        key_hash: keyHash,
        scope,
        user_id: userId,
        request_hash: requestHash,
        status: 'in_progress',
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      });
    }

    const response = await handler();

    if (adminSupabase && response && typeof response.clone === 'function') {
      const status = response.status || 200;
      const body = await response.clone().json().catch(() => null);
      if (status < 500 && body !== null) {
        await adminSupabase
          .from('idempotency_keys')
          .update({
            status: 'completed',
            response_status: status,
            response_body: body,
          })
          .eq('key_hash', keyHash);
      } else {
        await adminSupabase.from('idempotency_keys').delete().eq('key_hash', keyHash);
      }
    }

    return response;
  } catch (err) {
    if (adminSupabase) {
      await adminSupabase.from('idempotency_keys').delete().eq('key_hash', keyHash).catch(() => {});
    }
    throw err;
  } finally {
    await release();
  }
}
