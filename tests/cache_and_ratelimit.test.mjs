import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getOrSetSWR,
  getCacheNamespaceVersion,
  bumpCacheNamespace,
  deleteCache,
} from '../lib/cache.js';
import { enforceRateLimit, getClientIp, RATE_LIMIT_POLICIES } from '../lib/rateLimit.js';

test('getOrSetSWR coalesces concurrent cache misses (singleflight) and serves warm hits', async () => {
  const key = `test:singleflight:${Date.now()}:${Math.random()}`;
  let fetcherCalls = 0;

  const fetcher = async () => {
    fetcherCalls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return { items: [1, 2, 3], ts: Date.now() };
  };

  const results = await Promise.all([
    getOrSetSWR(key, fetcher, { ttlSeconds: 30, staleSeconds: 60 }),
    getOrSetSWR(key, fetcher, { ttlSeconds: 30, staleSeconds: 60 }),
    getOrSetSWR(key, fetcher, { ttlSeconds: 30, staleSeconds: 60 }),
  ]);

  assert.equal(fetcherCalls, 1);
  assert.deepEqual(results[0], results[1]);
  assert.deepEqual(results[1], results[2]);

  const cached = await getOrSetSWR(key, fetcher, { ttlSeconds: 30, staleSeconds: 60 });
  assert.equal(fetcherCalls, 1);
  assert.deepEqual(cached, results[0]);

  await deleteCache(key);
});

test('bumpCacheNamespace monotonically increments namespace epoch in O(1)', async () => {
  const ns = `test-ns-${Date.now()}`;
  const v1 = await getCacheNamespaceVersion(ns);
  const v2 = await bumpCacheNamespace(ns);
  const v3 = await getCacheNamespaceVersion(ns);

  assert.equal(v1, '1');
  assert.equal(v2, '2');
  assert.equal(v3, '2');
});

test('getClientIp prefers x-forwarded-for first hop, cf-connecting-ip, then x-real-ip', () => {
  const req1 = new Request('https://www.kart.cx/api/test', {
    headers: { 'x-forwarded-for': '41.215.10.2, 10.0.0.1' },
  });
  assert.equal(getClientIp(req1), '41.215.10.2');

  const req2 = new Request('https://www.kart.cx/api/test', {
    headers: { 'cf-connecting-ip': '102.176.1.5' },
  });
  assert.equal(getClientIp(req2), '102.176.1.5');
});

test('enforceRateLimit enforces sliding window fallback and returns 429 with Retry-After', async () => {
  const req = new Request('https://www.kart.cx/api/auth/send-phone-otp', {
    headers: { 'x-forwarded-for': '198.51.100.42' },
  });
  const uniqueKey = `test:otp:${Date.now()}:${Math.random()}`;
  const limit = RATE_LIMIT_POLICIES.otp.requests;

  for (let i = 0; i < limit; i++) {
    const res = await enforceRateLimit(req, 'otp', { customKey: uniqueKey });
    assert.equal(res.allowed, true);
  }

  const blocked = await enforceRateLimit(req, 'otp', { customKey: uniqueKey });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.response.status, 429);
  assert.ok(Number(blocked.headers['Retry-After']) >= 1);
  assert.equal(blocked.headers['X-RateLimit-Remaining'], '0');
});
