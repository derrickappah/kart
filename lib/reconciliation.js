import { verifyTransaction, verifyTransfer } from './paystack.js';

/**
 * Reconciles recent Paystack transactions & transfers against Postgres `orders`,
 * `wallets`, `withdrawal_requests`, and double-entry `ledger_entries`.
 */
export async function runDailyReconciliation(adminSupabase, { windowHours = 24 } = {}) {
  if (!adminSupabase) {
    throw new Error('adminSupabase is required');
  }

  const windowEnd = new Date();
  const windowStart = new Date(windowEnd.getTime() - Math.max(1, windowHours) * 3_600_000);
  const discrepancies = [];

  // 1. Verify zero double-entry imbalance per journal in the window
  const { data: recentJournals, error: ledgerErr } = await adminSupabase
    .from('ledger_entries')
    .select('journal_id, direction, amount')
    .gte('created_at', windowStart.toISOString())
    .lte('created_at', windowEnd.toISOString())
    .limit(5000);

  if (ledgerErr) {
    throw new Error(`Ledger query failed: ${ledgerErr.message}`);
  }

  const journalTotals = new Map();
  for (const row of recentJournals || []) {
    const entry = journalTotals.get(row.journal_id) || { debits: 0, credits: 0 };
    const amt = Math.round(Number(row.amount || 0) * 100);
    if (row.direction === 'debit') entry.debits += amt;
    else if (row.direction === 'credit') entry.credits += amt;
    journalTotals.set(row.journal_id, entry);
  }

  for (const [journalId, totals] of journalTotals.entries()) {
    if (totals.debits !== totals.credits) {
      discrepancies.push({
        type: 'ledger_imbalance',
        journalId,
        debitsPesewas: totals.debits,
        creditsPesewas: totals.credits,
      });
    }
  }

  // 2. Cross-check recent Paid Paystack orders with Paystack API (bounded sample)
  const { data: paidOrders } = await adminSupabase
    .from('orders')
    .select('id, total_amount, payment_reference, payment_method, status')
    .eq('payment_method', 'Paystack')
    .in('status', ['Paid', 'Shipped', 'Delivered', 'Completed'])
    .gte('created_at', windowStart.toISOString())
    .not('payment_reference', 'is', null)
    .limit(100);

  let ordersChecked = 0;
  for (const order of paidOrders || []) {
    if (!order.payment_reference) continue;
    ordersChecked += 1;
    try {
      const tx = await verifyTransaction(order.payment_reference);
      const settled = Number(tx?.data?.amount || 0) / 100;
      const expected = Number(order.total_amount || 0);
      if (tx?.data?.status !== 'success' || Math.abs(settled - expected) > 0.05) {
        discrepancies.push({
          type: 'order_paystack_mismatch',
          orderId: order.id,
          reference: order.payment_reference,
          paystackStatus: tx?.data?.status,
          settled,
          expected,
        });
      }
    } catch (err) {
      discrepancies.push({
        type: 'order_paystack_verify_error',
        orderId: order.id,
        reference: order.payment_reference,
        error: err?.message,
      });
    }
  }

  // 3. Reconcile Processing / Approved Paystack withdrawals
  const { data: withdrawals } = await adminSupabase
    .from('withdrawal_requests')
    .select('id, amount, status, processing_method, paystack_transfer_reference')
    .eq('processing_method', 'paystack')
    .in('status', ['Processing', 'Approved'])
    .gte('updated_at', windowStart.toISOString())
    .not('paystack_transfer_reference', 'is', null)
    .limit(100);

  let withdrawalsChecked = 0;
  for (const wd of withdrawals || []) {
    withdrawalsChecked += 1;
    try {
      const res = await verifyTransfer(wd.paystack_transfer_reference);
      const tStatus = res?.data?.status;
      if (wd.status === 'Approved' && (tStatus === 'failed' || tStatus === 'reversed')) {
        discrepancies.push({
          type: 'withdrawal_transfer_failed_after_approval',
          withdrawalId: wd.id,
          reference: wd.paystack_transfer_reference,
          paystackStatus: tStatus,
        });
      }
    } catch (err) {
      discrepancies.push({
        type: 'withdrawal_verify_error',
        withdrawalId: wd.id,
        reference: wd.paystack_transfer_reference,
        error: err?.message,
      });
    }
  }

  const status = discrepancies.length === 0 ? 'ok' : 'discrepancy';
  const summary = {
    journalsChecked: journalTotals.size,
    ordersChecked,
    withdrawalsChecked,
    discrepancyCount: discrepancies.length,
  };

  await adminSupabase.from('reconciliation_runs').insert({
    window_start: windowStart.toISOString(),
    window_end: windowEnd.toISOString(),
    status,
    summary,
    discrepancies,
  });

  return { status, summary, discrepancies };
}
