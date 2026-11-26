import { createNotification } from './notifications.js';

/**
 * Safely and idempotently refunds a late Paystack payment that arrives for an
 * already-Cancelled order by crediting the buyer's KART wallet once.
 */
export async function handleLatePaymentForCancelledOrder({
  adminSupabase,
  order,
  reference,
  paystackTransactionId,
  paidAmount,
  source = 'paystack',
}) {
  const refundAmount = Number(paidAmount);
  if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
    return { refunded: false, alreadyRefunded: false, reason: 'invalid_amount' };
  }

  const refundRef = `late_refund_${reference || order.id}`;

  // 1. Atomic claim on order.escrow_status
  const { data: claimedOrder, error: claimError } = await adminSupabase
    .from('orders')
    .update({
      escrow_status: 'Refunded',
      paystack_transaction_id: paystackTransactionId ? String(paystackTransactionId) : order.paystack_transaction_id,
      updated_at: new Date().toISOString(),
    })
    .eq('id', order.id)
    .in('status', ['Cancelled', 'cancelled'])
    .or('escrow_status.is.null,escrow_status.neq.Refunded')
    .select('id')
    .maybeSingle();

  if (claimError) {
    throw claimError;
  }

  if (!claimedOrder) {
    return { refunded: false, alreadyRefunded: true };
  }

  // 2. Atomic RPC deposit (idempotent by reference, row-locked wallet + double-entry ledger)
  const { data: depRes, error: depErr } = await adminSupabase.rpc('execute_wallet_deposit', {
    p_user_id: order.buyer_id,
    p_amount: refundAmount,
    p_reference: refundRef,
    p_description: `Late Payment Refund (Order #${order.id.slice(0, 8)} via ${source})`,
  });

  if (depErr) {
    // Rollback order claim on wallet failure so retry can safely recover
    await adminSupabase
      .from('orders')
      .update({ escrow_status: order.escrow_status || 'Held', updated_at: new Date().toISOString() })
      .eq('id', order.id);
    throw new Error(depErr.message || 'Failed to credit wallet for late refund');
  }

  if (depRes?.already_processed) {
    return { refunded: false, alreadyRefunded: true };
  }

  await adminSupabase.from('order_status_history').insert({
    order_id: order.id,
    old_status: 'Cancelled',
    new_status: 'Cancelled',
    changed_by: null,
    notes: `Late Paystack payment (${reference}) received after cancellation; GHS ${refundAmount.toFixed(2)} refunded to buyer wallet (${source}).`,
  });

  try {
    await createNotification(adminSupabase, {
      userId: order.buyer_id,
      type: 'Refunded',
      title: 'Payment Refunded to Wallet',
      message: `Order #${order.id.slice(0, 8)} was already cancelled, so your payment of GHS ${refundAmount.toFixed(2)} has been refunded to your Kart wallet.`,
      relatedOrderId: order.id,
    });
  } catch (notifErr) {
    console.error('[LatePaymentRefund] Notification error:', notifErr);
  }

  return { refunded: true, alreadyRefunded: false, amount: refundAmount };
}
