import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { verifyTransaction } from '@/lib/paystack';
import { handleLatePaymentForCancelledOrder } from '@/lib/latePaymentRefund';
import { invalidateProductCaches } from '@/lib/cache';
import { isValidUuid } from '@/lib/pagination';

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { orderId, reference } = body || {};
    if (!orderId || !isValidUuid(orderId) || !reference || typeof reference !== 'string') {
      return NextResponse.json({ error: 'Valid Order ID and reference are required' }, { status: 400 });
    }

    const cleanRef = reference.trim();
    const adminSupabase = createServiceRoleClient();

    const { data: order, error: orderError } = await adminSupabase
      .from('orders')
      .select('id, buyer_id, seller_id, product_id, quantity, total_amount, seller_payout_amount, currency, status, escrow_status, payment_reference, paystack_transaction_id, created_at')
      .eq('id', orderId)
      .eq('buyer_id', userId)
      .maybeSingle();

    if (orderError || !order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    if (order.status === 'Paid') {
      return NextResponse.json({
        success: true,
        message: 'Order already paid',
        order,
      });
    }

    const isAlreadyCancelled = order.status?.toLowerCase() === 'cancelled';

    let verification;
    try {
      verification = await verifyTransaction(cleanRef);
    } catch (verifyError) {
      if (isAlreadyCancelled) {
        return NextResponse.json({ success: false, error: 'Order has been cancelled.', currentStatus: 'Cancelled' }, { status: 400 });
      }
      return NextResponse.json({ success: false, message: 'Failed to verify with Paystack: ' + verifyError.message });
    }

    if (verification?.data?.status !== 'success') {
      if (isAlreadyCancelled) {
        return NextResponse.json({ success: false, error: 'Order has been cancelled.', currentStatus: 'Cancelled' }, { status: 400 });
      }
      return NextResponse.json({ success: false, message: 'Payment not successful' });
    }

    const paidCurrency = (verification.data.currency || '').toUpperCase();
    const expectedCurrency = (order.currency || 'GHS').toUpperCase();
    if (paidCurrency !== expectedCurrency) {
      return NextResponse.json({ success: false, message: 'Payment currency mismatch' }, { status: 400 });
    }

    const paidAmountGHS = Number(verification.data.amount || 0) / 100;
    const expectedAmount = parseFloat(order.total_amount);
    if (Math.abs(paidAmountGHS - expectedAmount) > 0.01) {
      return NextResponse.json({ success: false, message: 'Payment amount mismatch' }, { status: 400 });
    }

    let metadata = verification.data.metadata;
    if (typeof metadata === 'string') {
      try {
        metadata = JSON.parse(metadata);
      } catch {
        metadata = {};
      }
    }
    metadata = metadata || {};

    const referenceMatches =
      order.payment_reference === cleanRef ||
      metadata.order_id === order.id ||
      cleanRef.startsWith(`order_${order.id}_`);

    if (!referenceMatches) {
      return NextResponse.json({ success: false, message: 'Payment reference mismatch' }, { status: 400 });
    }

    // Prevent cross-order reference replay
    const { data: duplicateOrder } = await adminSupabase
      .from('orders')
      .select('id')
      .eq('payment_reference', cleanRef)
      .neq('id', order.id)
      .maybeSingle();

    if (duplicateOrder) {
      return NextResponse.json({ success: false, message: 'Payment reference already assigned to another order' }, { status: 409 });
    }

    if (isAlreadyCancelled) {
      await handleLatePaymentForCancelledOrder({
        adminSupabase,
        order,
        reference: cleanRef,
        paystackTransactionId: verification.data.id,
        paidAmount: paidAmountGHS,
        source: 'paystack_verify',
      });
      return NextResponse.json(
        {
          success: false,
          refunded: true,
          error: 'This order was cancelled. Your payment has been refunded to your Kart wallet.',
          currentStatus: 'Cancelled',
        },
        { status: 400 }
      );
    }

    const { data: fulfillRes, error: fulfillErr } = await adminSupabase.rpc(
      'execute_paystack_order_fulfillment',
      {
        p_order_id: order.id,
        p_reference: cleanRef,
        p_paystack_tx_id: String(verification.data.id || ''),
        p_paid_amount: paidAmountGHS,
      }
    );

    if (fulfillErr) {
      return NextResponse.json({ error: fulfillErr.message || 'Failed to update order' }, { status: 500 });
    }

    if (fulfillRes?.product_sold && fulfillRes?.product_id) {
      await invalidateProductCaches([fulfillRes.product_id]);
    }

    if (fulfillRes?.status === 'Paid') {
      return NextResponse.json({
        success: true,
        message: fulfillRes.already_processed ? 'Order already paid' : 'Payment verified and order updated',
      });
    }

    return NextResponse.json({
      success: false,
      message: `Order status is ${fulfillRes?.status || order.status}, cannot verify payment`,
      currentStatus: fulfillRes?.status || order.status,
    });
  } catch (error) {
    console.error('Payment verification error:', error);
    return NextResponse.json({ error: error.message || 'Failed to verify payment' }, { status: 500 });
  }
}
