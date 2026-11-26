import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidUuid,
  encodeCursor,
  decodeCursor,
  applyKeysetPagination,
  buildCursorPage,
} from '../lib/pagination.js';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';

test('isValidUuid accepts RFC UUIDs and rejects injection payloads', () => {
  assert.equal(isValidUuid(UUID_1), true);
  assert.equal(isValidUuid(`  ${UUID_2}  `), true);
  assert.equal(isValidUuid('not-a-uuid'), false);
  assert.equal(isValidUuid(`${UUID_1},id.eq.${UUID_2}`), false);
  assert.equal(isValidUuid(''), false);
  assert.equal(isValidUuid(null), false);
});

test('encodeCursor and decodeCursor round-trip timestamp, id, and finite sortValue', () => {
  const token = encodeCursor({
    createdAt: '2026-11-26T12:00:00.000Z',
    id: UUID_1,
    sortValue: 149.99,
  });
  assert.equal(typeof token, 'string');

  const decoded = decodeCursor(token);
  assert.deepEqual(decoded, {
    createdAt: '2026-11-26T12:00:00.000Z',
    id: UUID_1,
    sortValue: 149.99,
  });
});

test('decodeCursor rejects malformed tokens, invalid dates, and non-UUID ids', () => {
  assert.equal(decodeCursor(''), null);
  assert.equal(decodeCursor('!!!invalid-base64!!!'), null);

  const badUuid = Buffer.from(JSON.stringify({ ts: '2026-11-26T12:00:00Z', id: 'bad-id' })).toString('base64url');
  assert.equal(decodeCursor(badUuid), null);

  const badDate = Buffer.from(JSON.stringify({ ts: 'not-a-date', id: UUID_1 })).toString('base64url');
  assert.equal(decodeCursor(badDate), null);

  assert.equal(decodeCursor('a'.repeat(600)), null);
});

test('applyKeysetPagination builds deterministic tuple predicate without PostgREST injection', () => {
  let capturedOr = null;
  const fakeQuery = {
    or(expr) {
      capturedOr = expr;
      return this;
    },
  };

  const cursor = { createdAt: '2026-11-26T12:00:00.000Z', id: UUID_1, sortValue: 500 };
  applyKeysetPagination(fakeQuery, cursor, { direction: 'desc', sortColumn: 'created_at' });
  assert.equal(
    capturedOr,
    `created_at.lt.2026-11-26T12:00:00.000Z,and(created_at.eq.2026-11-26T12:00:00.000Z,id.lt.${UUID_1})`
  );

  // Ascending + unsafe sortColumn falls back safely to created_at
  applyKeysetPagination(fakeQuery, cursor, { direction: 'asc', sortColumn: 'price;DROP TABLE' });
  assert.equal(
    capturedOr,
    `created_at.gt.2026-11-26T12:00:00.000Z,and(created_at.eq.2026-11-26T12:00:00.000Z,id.gt.${UUID_1})`
  );
});

test('buildCursorPage slices limit+1 rows and emits nextCursor only when hasMore=true', () => {
  const rows = [
    { id: UUID_1, created_at: '2026-11-26T12:03:00.000Z', price: 10 },
    { id: UUID_2, created_at: '2026-11-26T12:02:00.000Z', price: 20 },
    { id: UUID_3, created_at: '2026-11-26T12:01:00.000Z', price: 30 },
  ];

  const page1 = buildCursorPage(rows, 2);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.items.length, 2);
  assert.equal(page1.items[1].id, UUID_2);
  assert.equal(decodeCursor(page1.nextCursor)?.id, UUID_2);

  const pageLast = buildCursorPage(rows.slice(0, 2), 2);
  assert.equal(pageLast.hasMore, false);
  assert.equal(pageLast.items.length, 2);
  assert.equal(pageLast.nextCursor, null);
});
