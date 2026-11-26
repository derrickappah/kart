import { Ratelimit } from '@upstash/ratelimit';
import { NextResponse } from 'next/server.js';
import redis from './redis.js';

export const RATE_LIMIT_POLICIES = {
  auth: { requests: 20, window: '1 m', windowMs: 60_000 },
  otp: { requests: 3, window: '5 m', windowMs: 300_000 },
  otpHourly: { requests: 10, window: '1 h', windowMs: 3_600_000 },
  otpVerify: { requests: 10, window: '10 m', windowMs: 600_000 },
  checkout: { requests: 20, window: '1 m', windowMs: 60_000 },
  upload: { requests: 30, window: '1 m', windowMs: 60_000 },
  report: { requests: 10, window: '10 m', windowMs: 600_000 },
  search: { requests: 120, window: '1 m', windowMs: 60_000 },
  counter: { requests: 120, window: '1 m', windowMs: 60_000 },
  mutation: { requests: 60, window: '1 m', windowMs: 60_000 },
  presence: { requests: 60, window: '1 m', windowMs: 60_000 },
};

const upstashLimiters = new Map();
const localWindows = new Map(); // fallback when Redis is unavailable

function getUpstashLimiter(bucket) {
  if (!redis) return null;
  if (upstashLimiters.has(bucket)) return upstashLimiters.get(bucket);
  const policy = RATE_LIMIT_POLICIES[bucket] || RATE_LIMIT_POLICIES.mutation;
  const limiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(policy.requests, policy.window),
    analytics: false,
    prefix: `rl:${bucket}`,
  });
  upstashLimiters.set(bucket, limiter);
  return limiter;
}

function checkLocalSlidingWindow(bucket, identifier) {
  const policy = RATE_LIMIT_POLICIES[bucket] || RATE_LIMIT_POLICIES.mutation;
  const key = `${bucket}:${identifier}`;
  const now = Date.now();
  const cutoff = now - policy.windowMs;
  const prev = localWindows.get(key) || [];
  const valid = prev.filter((ts) => ts > cutoff);

  if (localWindows.size > 5000 && !localWindows.has(key)) {
    const first = localWindows.keys().next().value;
    if (first !== undefined) localWindows.delete(first);
  }

  if (valid.length >= policy.requests) {
    const oldest = valid[0] || now;
    const reset = oldest + policy.windowMs;
    localWindows.set(key, valid);
    return {
      success: false,
      limit: policy.requests,
      remaining: 0,
      reset,
    };
  }

  valid.push(now);
  localWindows.set(key, valid);
  return {
    success: true,
    limit: policy.requests,
    remaining: Math.max(0, policy.requests - valid.length),
    reset: now + policy.windowMs,
  };
}

export function getClientIp(request) {
  if (!request?.headers?.get) return 'unknown';
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-real-ip') ||
    'unknown'
  );
}

/**
 * Enforce sliding-window rate limits keyed by IP and/or userId.
 * Returns { allowed, headers, response }.
 */
export async function enforceRateLimit(request, bucket = 'mutation', { userId = null, customKey = null } = {}) {
  const ip = getClientIp(request);
  const policy = RATE_LIMIT_POLICIES[bucket] || RATE_LIMIT_POLICIES.mutation;
  const keys = [];

  if (customKey) {
    keys.push(String(customKey));
  } else {
    if (userId) keys.push(`u:${userId}`);
    if (ip && ip !== 'unknown') keys.push(`ip:${ip}`);
    if (keys.length === 0) keys.push('ip:unknown');
  }

  const limiter = getUpstashLimiter(bucket);
  let aggregate = {
    success: true,
    limit: policy.requests,
    remaining: policy.requests,
    reset: Date.now() + policy.windowMs,
  };

  for (const key of keys) {
    let result;
    if (limiter) {
      try {
        result = await limiter.limit(key);
      } catch {
        result = checkLocalSlidingWindow(bucket, key);
      }
    } else {
      result = checkLocalSlidingWindow(bucket, key);
    }

    if (result.remaining < aggregate.remaining) {
      aggregate = result;
    } else {
      aggregate.reset = Math.max(aggregate.reset, result.reset);
    }

    if (!result.success) {
      const retryAfterSec = Math.max(1, Math.ceil((result.reset - Date.now()) / 1000));
      const headers = {
        'X-RateLimit-Limit': String(result.limit),
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': String(Math.ceil(result.reset / 1000)),
        'Retry-After': String(retryAfterSec),
      };
      return {
        allowed: false,
        headers,
        response: NextResponse.json(
          { error: 'Too many requests. Please slow down and try again shortly.', retryAfter: retryAfterSec },
          { status: 429, headers }
        ),
      };
    }
  }

  const headers = {
    'X-RateLimit-Limit': String(aggregate.limit),
    'X-RateLimit-Remaining': String(aggregate.remaining),
    'X-RateLimit-Reset': String(Math.ceil(aggregate.reset / 1000)),
  };

  return {
    allowed: true,
    headers,
    response: null,
  };
}

export function _resetLocalRateLimitsForTests() {
  localWindows.clear();
}
