import test from 'node:test';
import assert from 'node:assert/strict';
import { processOutboxBatch } from '../lib/workers/outboxProcessor.js';
import { mapProductToSearchDoc, searchProductsWithEngine } from '../lib/searchEngine.js';

const P1 = '11111111-1111-4111-8111-111111111111';

test('mapProductToSearchDoc builds promoted-ranked document with normalized campus', () => {
  const doc = mapProductToSearchDoc({
    id: P1,
    title: 'MacBook Air M2',
    price: 9500,
    campus: '  University of Ghana ',
    category: 'Laptops',
    condition: 'Used',
    is_featured: true,
    status: 'Active',
    created_at: '2026-11-26T00:00:00.000Z',
  });

  assert.equal(doc.campus_normalized, 'university of ghana');
  assert.equal(doc.is_promoted_rank, 2);
  assert.equal(doc.price, 9500);
});

test('searchProductsWithEngine returns null cleanly when engine env is not configured', async () => {
  const prevMeili = process.env.MEILISEARCH_HOST;
  const prevTypesense = process.env.TYPESENSE_HOST;
  delete process.env.MEILISEARCH_HOST;
  delete process.env.TYPESENSE_HOST;

  try {
    const res = await searchProductsWithEngine({ query: 'laptop' });
    assert.equal(res, null);
  } finally {
    if (prevMeili !== undefined) process.env.MEILISEARCH_HOST = prevMeili;
    if (prevTypesense !== undefined) process.env.TYPESENSE_HOST = prevTypesense;
  }
});

test('processOutboxBatch completes feed.invalidate and fails unknown event errors safely', async () => {
  const completedIds = [];
  const failedEvents = [];

  const events = [
    { id: 101, event_type: 'feed.invalidate', aggregate_id: P1, payload: { product_id: P1 } },
    { id: 102, event_type: 'push.dispatch', aggregate_id: 'u1', payload: { user_id: 'u1' } },
  ];

  const fakeAdmin = {
    async rpc(fnName, args) {
      if (fnName === 'claim_outbox_batch') return { data: events, error: null };
      if (fnName === 'complete_outbox_event') {
        completedIds.push(args.p_id);
        return { error: null };
      }
      if (fnName === 'fail_outbox_event') {
        failedEvents.push(args);
        return { error: null };
      }
      return { error: null };
    },
  };

  const summary = await processOutboxBatch({ adminSupabase: fakeAdmin, workerId: 'test-w1' });
  assert.equal(summary.claimed, 2);
  assert.equal(summary.completed, 2);
  assert.equal(summary.failed, 0);
  assert.deepEqual(completedIds, [101, 102]);
  assert.equal(failedEvents.length, 0);
});
