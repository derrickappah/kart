import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bufferProductView,
  bufferProductShare,
  bufferAdEvent,
  flushCountersToPostgres,
} from '../lib/counters.js';
import { computeTrendingScore, getFeedZSetKey } from '../lib/feedEngine.js';

const P1 = '11111111-1111-4111-8111-111111111111';
const AD1 = '22222222-2222-4222-8222-222222222222';

test('write-behind buffers aggregate product views/shares and ad events into single batched RPC flushes', async () => {
  await bufferProductView(P1, 'viewer-a');
  await bufferProductView(P1, 'viewer-b');
  await bufferProductShare(P1);
  await bufferAdEvent(AD1, 'view', 'viewer-a');
  await bufferAdEvent(AD1, 'click', 'viewer-a');

  const rpcCalls = [];
  const fakeAdminSupabase = {
    async rpc(fnName, params) {
      rpcCalls.push({ fnName, params });
      return { data: 1, error: null };
    },
  };

  const stats = await flushCountersToPostgres(fakeAdminSupabase);
  assert.equal(stats.productsFlushed, 1);
  assert.equal(stats.adsFlushed, 1);
  assert.equal(stats.totalProductEvents, 3);
  assert.equal(stats.totalAdEvents, 2);

  const productRpc = rpcCalls.find((c) => c.fnName === 'flush_product_counters');
  assert.ok(productRpc);
  assert.deepEqual(productRpc.params.p_product_ids, [P1]);
  assert.deepEqual(productRpc.params.p_view_deltas, [2]);
  assert.deepEqual(productRpc.params.p_share_deltas, [1]);

  const adRpc = rpcCalls.find((c) => c.fnName === 'flush_ad_counters');
  assert.ok(adRpc);
  assert.deepEqual(adRpc.params.p_ad_ids, [AD1]);
  assert.deepEqual(adRpc.params.p_view_deltas, [1]);
  assert.deepEqual(adRpc.params.p_click_deltas, [1]);
});

test('computeTrendingScore ranks promoted/engaged items ahead of cold items and builds slugged ZSET keys', () => {
  const now = Date.now();
  const coldScore = computeTrendingScore(
    { created_at: new Date(now - 72 * 3_600_000).toISOString(), views_count: 1, likes_count: 0, shares_count: 0 },
    now
  );
  const hotPromotedScore = computeTrendingScore(
    { created_at: new Date(now - 3_600_000).toISOString(), views_count: 200, likes_count: 15, shares_count: 4, is_featured: true },
    now
  );

  assert.ok(hotPromotedScore > coldScore);
  assert.equal(getFeedZSetKey({ campus: 'University of Ghana', sort: 'newest' }), 'feed:zset:campus:university-of-ghana:newest');
  assert.equal(getFeedZSetKey({ category: 'Electronics', sort: 'trending' }), 'feed:zset:category:electronics:trending');
  assert.equal(getFeedZSetKey({ sort: 'newest' }), 'feed:zset:global:newest');
});
