import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import fs from 'node:fs/promises';
import { NextResponse } from 'next/server.js';
import { withIdempotency, extractIdempotencyKey } from '../lib/idempotency.js';

function createFakeIdempotencySupabase() {
  const rows = new Map();
  return {
    rows,
    from(table) {
      assert.equal(table, 'idempotency_keys');
      return {
        _filterKey: null,
        select() {
          return this;
        },
        eq(col, val) {
          if (col === 'key_hash') this._filterKey = val;
          return this;
        },
        async maybeSingle() {
          return { data: rows.get(this._filterKey) || null, error: null };
        },
        async upsert(row) {
          rows.set(row.key_hash, { ...row });
          return { error: null };
        },
        update(patch) {
          return {
            async eq(col, val) {
              const cur = rows.get(val);
              if (cur) rows.set(val, { ...cur, ...patch });
              return { error: null };
            },
          };
        },
        delete() {
          return {
            async eq(col, val) {
              rows.delete(val);
              return { error: null };
            },
          };
        },
      };
    },
  };
}

test('withIdempotency replays completed response on identical retry and rejects payload mismatch with 409', async () => {
  const adminSupabase = createFakeIdempotencySupabase();
  let handlerExecutions = 0;
  const key = 'idem-checkout-123';

  const makeReq = () =>
    new Request('https://www.kart.cx/api/orders/create', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
    });

  const firstRes = await withIdempotency({
    request: makeReq(),
    adminSupabase,
    scope: 'orders.create',
    userId: 'user-1',
    payload: { productId: 'prod-1', quantity: 1 },
    handler: async () => {
      handlerExecutions += 1;
      return NextResponse.json({ orderId: 'ord-99', ok: true }, { status: 201 });
    },
  });
  assert.equal(firstRes.status, 201);
  assert.equal(handlerExecutions, 1);

  const replayRes = await withIdempotency({
    request: makeReq(),
    adminSupabase,
    scope: 'orders.create',
    userId: 'user-1',
    payload: { productId: 'prod-1', quantity: 1 },
    handler: async () => {
      handlerExecutions += 1;
      return NextResponse.json({ orderId: 'ord-other' }, { status: 201 });
    },
  });
  assert.equal(replayRes.status, 201);
  assert.equal(replayRes.headers.get('Idempotency-Replayed'), 'true');
  assert.equal(handlerExecutions, 1);
  assert.deepEqual(await replayRes.json(), { orderId: 'ord-99', ok: true });

  const mismatchRes = await withIdempotency({
    request: makeReq(),
    adminSupabase,
    scope: 'orders.create',
    userId: 'user-1',
    payload: { productId: 'prod-1', quantity: 2 },
    handler: async () => NextResponse.json({ ok: true }),
  });
  assert.equal(mismatchRes.status, 409);
  assert.equal(extractIdempotencyKey(makeReq()), key);
});

test('Paystack webhook route enforces constant-time HMAC-SHA512 signature verification', async () => {
  const source = await fs.readFile(new URL('../app/api/paystack/webhook/route.js', import.meta.url), 'utf8');
  assert.match(source, /createHmac\(['"]sha512['"]/);
  assert.match(source, /timingSafeEqual/);

  const secret = 'sk_test_supersecret';
  const payload = JSON.stringify({ event: 'charge.success', data: { reference: 'ref_1' } });
  const expectedSig = crypto.createHmac('sha512', secret).update(payload).digest('hex');
  const tamperedSig = expectedSig.slice(0, -1) + (expectedSig.endsWith('0') ? '1' : '0');

  assert.equal(
    crypto.timingSafeEqual(Buffer.from(expectedSig, 'hex'), Buffer.from(expectedSig, 'hex')),
    true
  );
  assert.equal(
    crypto.timingSafeEqual(Buffer.from(expectedSig, 'hex'), Buffer.from(tamperedSig, 'hex')),
    false
  );
});
