import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const MIGRATIONS_DIR = new URL('../supabase/migrations/', import.meta.url);

async function readMigration(filename) {
  return fs.readFile(new URL(filename, MIGRATIONS_DIR), 'utf8');
}

test('2026112601 defines keyset indexes, FTS search_vector, follow triggers, unread read state & batch flushes', async () => {
  const sql = await readMigration('2026112601_indexes_fts_and_denormalization.sql');
  assert.match(sql, /search_products_fts/i);
  assert.match(sql, /conversation_read_state/i);
  assert.match(sql, /mark_conversation_read/i);
  assert.match(sql, /flush_product_counters/i);
  assert.match(sql, /get_admin_dashboard_kpis/i);
  assert.match(sql, /reconcile_profile_follow_counts/i);
});

test('2026112602 locks financial RPCs exclusively to service_role and creates ledger & idempotency tables', async () => {
  const sql = await readMigration('2026112602_financial_ledger_and_idempotency.sql');
  for (const table of ['idempotency_keys', 'paystack_webhook_events', 'ledger_accounts', 'ledger_entries', 'reconciliation_runs']) {
    assert.ok(sql.includes(table), `Missing table ${table}`);
  }
  for (const rpc of [
    'execute_wallet_payment',
    'execute_escrow_release',
    'execute_wallet_withdrawal',
    'execute_wallet_deposit',
    'execute_paystack_order_fulfillment',
    'execute_admin_order_refund',
    'claim_withdrawal_for_payout',
    'finalize_withdrawal_payout',
    'increment_delivery_verification_attempts',
  ]) {
    assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${rpc}`, 'i'), `Missing REVOKE on ${rpc}`);
    assert.match(sql, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${rpc}.*TO service_role`, 'i'), `Missing GRANT to service_role on ${rpc}`);
  }
});

test('2026112603 drops synchronous pg_net push trigger and creates SKIP LOCKED transactional outbox', async () => {
  const sql = await readMigration('2026112603_transactional_outbox.sql');
  assert.match(sql, /DROP TRIGGER IF EXISTS on_notification_created/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.outbox_events/i);
  assert.match(sql, /FOR UPDATE SKIP LOCKED/i);
  assert.match(sql, /trg_products_search_outbox/i);
});

test('2026112604 configures partitioned messages/notifications/wallet tables and pg_cron retention jobs', async () => {
  const sql = await readMigration('2026112604_partitioning_and_archival.sql');
  assert.match(sql, /PARTITION BY RANGE \(created_at\)/i);
  assert.match(sql, /ensure_time_partitions/i);
  assert.match(sql, /purge_expired_ephemeral_records/i);
  assert.match(sql, /expire_completed_promotions/i);
});

test('2026112605 restricts atomic verify_user_otp RPC to service_role', async () => {
  const sql = await readMigration('2026112605_otp_atomic_rpc.sql');
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.verify_user_otp/i);
  assert.match(sql, /FOR UPDATE/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.verify_user_otp.*FROM PUBLIC, anon, authenticated/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.verify_user_otp.*TO service_role/i);
});
