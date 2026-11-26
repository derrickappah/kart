import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createServiceRoleClient } from '@/utils/supabase/server';
import { verifyTransaction } from '@/lib/paystack';
import { createNotification } from '@/lib/notifications';
import { handleLatePaymentForCancelledOrder } from '@/lib/latePaymentRefund';
import { invalidateProductCaches } from '@/lib/cache';
import { isValidUuid } from '@/lib/pagination';

export const runtime = 'nodejs';

function verifyPaystackSignature(bodyText, signature, secret) {
  if (!signature || typeof signature !== 'string' || !secret) return false;
  const expectedHex = crypto.createHmac('sha512', secret).update(bodyText).digest('hex');
  try {
    const a = Buffer.from(expectedHex, 'hex');
    const b = Buffer.from(signature.trim(), 'hex');
    if (a.length !== b.length || a.length === 0) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export async function POST(request) {
  const adminSupabase = createServiceRoleClient();
  let eventKey = null;

  try {
    const rawBody = await request.text();
    const signature = request.headers.get('x-paystack-signature');
    const secret = process.env.PAYSTACK_SECRET_KEY;

    if (!signature) {
      return NextResponse.json({ error: 'No signature' }, { status: 401 });
    }
    if (!secret) {
      return NextResponse.json({ error: 'Paystack secret key not configured' }, { status: 500 });
    }

    // Verify HMAC-SHA512 BEFORE parsing JSON
    if (!verifyPaystackSignature(rawBody, signature, secret)) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const event = payload?.event;
    const data = payload?.data || {};
    const reference = data?.reference ? String(data.reference).trim() : null;
    const payloadHash = crypto.createHash('sha256').update(rawBody).digest('hex');
    eventKey = payload?.id
      ? `ps_evt_${payload.id}`
      : `ps_${event || 'unknown'}_${reference || payloadHash.slice(0, 24)}`;

    // Event deduplication via paystack_webhook_events
    const { data: existingEvent } = await adminSupabase
      .from('paystack_webhook_events')
      .select('status')
      .eq('event_key', eventKey)
      .maybeSingle();

    if (existingEvent?.status === 'processed') {
      return NextResponse.json({ message: 'Webhook event already processed' }, { status: 200 });
    }

    await adminSupabase.from('paystack_webhook_events').upsert({
      event_key: eventKey,
      event_type: String(event || 'unknown'),
      paystack_event_id: payload?.id ? String(payload.id) : null,
      reference,
      status: 'processing',
      payload_hash: payloadHash,
    });

    const markProcessed = async () => {
      if (!eventKey) return;
      await adminSupabase
        .from('paystack_webhook_events')
        .update({ status: 'processed', processed_at: new Date().toISOString(), last_error: null })
        .eq('event_key', eventKey);
    };

    // ------------------------------------------------------------------------
    // Handle Transfer Events (Withdrawals reconciliation)
    // ------------------------------------------------------------------------
    if (event === 'transfer.success' || event === 'transfer.failed' || event === 'transfer.reversed') {
      if (reference) {
        const { data: wdReq } = await adminSupabase
          .from('withdrawal_requests')
          .select('id, status')
          .eq('paystack_transfer_reference', reference)
          .maybeSingle();

        if (wdReq && ['Pending', 'Processing'].includes(wdReq.status)) {
          const outcome = event === 'transfer.success' ? 'approved' : 'rejected';
          const notes =
            event === 'transfer.success'
              ? `Paystack transfer succeeded (Ref: ${reference})`
              : `Paystack ${event} (Ref: ${reference}): ${data?.reason || 'Transfer failed/reversed'}`;

          await adminSupabase.rpc('finalize_withdrawal_payout', {
            p_request_id: wdReq.id,
            p_outcome: outcome,
            p_admin_id: null,
            p_notes: notes,
            p_manual_meta: {
              processing_method: 'paystack',
              transfer_reference: reference,
              transfer_code: data?.transfer_code || null,
            },
          });
        }
      }

      await markProcessed();
      return NextResponse.json({ message: `Transfer event ${event} handled` }, { status: 200 });
    }

    // ------------------------------------------------------------------------
    // Handle charge.success
    // ------------------------------------------------------------------------
    if (event === 'charge.success') {
      if (!reference) {
        return NextResponse.json({ error: 'Missing transaction reference' }, { status: 400 });
      }

      const verification = await verifyTransaction(reference);
      if (verification?.data?.status !== 'success') {
        return NextResponse.json({ error: 'Transaction not successful' }, { status: 400 });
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

      let type = metadata.type;
      if (!type && Array.isArray(metadata.custom_fields)) {
        const typeField = metadata.custom_fields.find((f) => f.variable_name === 'type');
        if (typeField) {
          type = typeField.value === 'Wallet Deposit' ? 'wallet_deposit' : typeField.value;
        }
      }
      if (!type && (reference.startsWith('wdp_') || reference.startsWith('wallet_dep_'))) {
        type = 'wallet_deposit';
      }

      const paidCurrency = (verification.data.currency || '').toUpperCase();
      const paidAmountGHS = Number(verification.data.amount || 0) / 100;

      // 1. Wallet Deposit
      if (type === 'wallet_deposit') {
        if (paidCurrency !== 'GHS') {
          return NextResponse.json({ error: 'Wallet deposit currency must be GHS' }, { status: 400 });
        }

        let userId = metadata.user_id;
        if (!userId && reference.startsWith('wdp_')) {
          const candidate = reference.split('_')[1];
          if (isValidUuid(candidate)) userId = candidate;
        }
        if (!userId && verification.data.customer?.email) {
          const { data: profile } = await adminSupabase
            .from('profiles')
            .select('id')
            .eq('email', String(verification.data.customer.email).toLowerCase())
            .maybeSingle();
          if (profile?.id) userId = profile.id;
        }

        if (!userId || !isValidUuid(userId)) {
          return NextResponse.json({ error: 'Missing or invalid user_id' }, { status: 400 });
        }

        const { error: depErr } = await adminSupabase.rpc('execute_wallet_deposit', {
          p_user_id: userId,
          p_amount: paidAmountGHS,
          p_reference: reference,
          p_description: 'Wallet Deposit via Paystack',
        });

        if (depErr) {
          throw new Error(depErr.message);
        }

        await markProcessed();
        return NextResponse.json({ message: 'Wallet deposit processed successfully' }, { status: 200 });
      }

      // 2. Promotion Payment
      if (type === 'promotion' || reference.startsWith('ad_')) {
        if (paidCurrency !== 'GHS') {
          return NextResponse.json({ error: 'Payment currency must be GHS' }, { status: 400 });
        }

        let adId = metadata.advertisement_id;
        if (!adId && reference.startsWith('ad_')) {
          adId = reference.split('_')[1];
        }
        if (!adId || !isValidUuid(adId)) {
          return NextResponse.json({ error: 'Missing advertisement_id' }, { status: 400 });
        }

        const { data: ad, error: adError } = await adminSupabase
          .from('advertisements')
          .select('*')
          .eq('id', adId)
          .maybeSingle();

        if (adError || !ad) {
          return NextResponse.json({ error: 'Advertisement not found' }, { status: 404 });
        }

        const expectedCost = parseFloat(ad.cost);
        if (Math.abs(paidAmountGHS - expectedCost) > 0.01) {
          return NextResponse.json({ error: 'Payment amount does not match promotion cost' }, { status: 400 });
        }

        if (ad.status === 'Active') {
          await markProcessed();
          return NextResponse.json({ message: 'Advertisement already active' }, { status: 200 });
        }

        const dbDurationHours =
          (new Date(ad.end_date).getTime() - new Date(ad.start_date).getTime()) / (1000 * 60 * 60) || 24;

        const { data: existingActiveAd } = await adminSupabase
          .from('advertisements')
          .select('end_date')
          .eq('product_id', ad.product_id)
          .eq('ad_type', ad.ad_type)
          .eq('status', 'Active')
          .neq('id', adId)
          .gte('end_date', new Date().toISOString())
          .order('end_date', { ascending: false })
          .limit(1)
          .maybeSingle();

        const baseDate = existingActiveAd ? new Date(existingActiveAd.end_date) : new Date();
        const newEndDate = new Date(baseDate.getTime() + dbDurationHours * 60 * 60 * 1000);

        const { data: updatedAd, error: updateAdError } = await adminSupabase
          .from('advertisements')
          .update({
            status: 'Active',
            start_date: baseDate.toISOString(),
            end_date: newEndDate.toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', adId)
          .eq('status', 'Paused')
          .select('id')
          .maybeSingle();

        if (updateAdError) throw updateAdError;

        if (updatedAd) {
          const productUpdates =
            ad.ad_type === 'Featured'
              ? { is_featured: true }
              : ad.ad_type === 'Boost'
                ? { is_boosted: true, boost_expires_at: newEndDate.toISOString() }
                : {};

          if (Object.keys(productUpdates).length > 0) {
            await adminSupabase.from('products').update(productUpdates).eq('id', ad.product_id);
          }

          await Promise.allSettled([
            invalidateProductCaches([ad.product_id]),
            createNotification(adminSupabase, {
              userId: ad.seller_id,
              type: 'PromotionActivated',
              title: 'Promotion Activated!',
              message: `Your listing "${ad.ad_type}" promotion has been activated.`,
            }),
          ]);
        }

        await markProcessed();
        return NextResponse.json({ message: 'Promotion activated successfully' }, { status: 200 });
      }

      // 3. Subscription Payment
      let subscription = null;
      const { data: refSub } = await adminSupabase
        .from('subscriptions')
        .select('*, plan:subscription_plans(*)')
        .eq('payment_reference', reference)
        .maybeSingle();
      subscription = refSub;

      if (!subscription && metadata.subscription_id && isValidUuid(metadata.subscription_id)) {
        const { data: metaSub } = await adminSupabase
          .from('subscriptions')
          .select('*, plan:subscription_plans(*)')
          .eq('id', metadata.subscription_id)
          .maybeSingle();
        subscription = metaSub;
      }

      if (subscription) {
        if (paidCurrency !== 'GHS') {
          return NextResponse.json({ error: 'Subscription currency must be GHS' }, { status: 400 });
        }
        const planPrice = parseFloat(subscription.plan?.price || 0);
        if (planPrice > 0 && Math.abs(paidAmountGHS - planPrice) > 0.01) {
          return NextResponse.json({ error: 'Subscription amount mismatch' }, { status: 400 });
        }

        if (subscription.status === 'Active') {
          await markProcessed();
          return NextResponse.json({ message: 'Subscription already active' }, { status: 200 });
        }

        const { data: activatedSub } = await adminSupabase
          .from('subscriptions')
          .update({
            status: 'Active',
            payment_reference: reference,
            updated_at: new Date().toISOString(),
          })
          .eq('id', subscription.id)
          .eq('status', 'Pending')
          .select('id')
          .maybeSingle();

        if (activatedSub) {
          await createNotification(adminSupabase, {
            userId: subscription.user_id,
            type: 'SubscriptionActivated',
            title: 'Subscription Activated',
            message: `Your ${subscription.plan?.name || 'subscription'} has been activated successfully!`,
          });
        }

        await markProcessed();
        return NextResponse.json({ message: 'Subscription payment processed successfully' }, { status: 200 });
      }

      // 4. Order Payment
      let { data: order } = await adminSupabase
        .from('orders')
        .select('id, buyer_id, seller_id, product_id, total_amount, currency, status, escrow_status, paystack_transaction_id')
        .eq('payment_reference', reference)
        .maybeSingle();

      if (!order && metadata.order_id && isValidUuid(metadata.order_id)) {
        const { data: metaOrder } = await adminSupabase
          .from('orders')
          .select('id, buyer_id, seller_id, product_id, total_amount, currency, status, escrow_status, paystack_transaction_id')
          .eq('id', metadata.order_id)
          .maybeSingle();
        order = metaOrder;
      }

      if (!order) {
        return NextResponse.json({ error: 'Resource not found' }, { status: 404 });
      }

      const expectedCurrency = (order.currency || 'GHS').toUpperCase();
      const expectedAmount = parseFloat(order.total_amount);
      if (paidCurrency !== expectedCurrency) {
        return NextResponse.json({ error: 'Payment currency mismatch' }, { status: 400 });
      }
      if (Math.abs(paidAmountGHS - expectedAmount) > 0.01) {
        return NextResponse.json({ error: 'Payment amount mismatch' }, { status: 400 });
      }

      if (order.status?.toLowerCase() === 'cancelled') {
        await handleLatePaymentForCancelledOrder({
          adminSupabase,
          order,
          reference,
          paystackTransactionId: verification.data.id,
          paidAmount: paidAmountGHS,
          source: 'paystack_webhook',
        });
        await markProcessed();
        return NextResponse.json(
          { message: 'Late payment for cancelled order refunded to buyer wallet' },
          { status: 200 }
        );
      }

      const { data: fulfillRes, error: fulfillErr } = await adminSupabase.rpc(
        'execute_paystack_order_fulfillment',
        {
          p_order_id: order.id,
          p_reference: reference,
          p_paystack_tx_id: String(verification.data.id || ''),
          p_paid_amount: paidAmountGHS,
        }
      );

      if (fulfillErr) {
        throw new Error(fulfillErr.message);
      }

      if (fulfillRes?.product_sold && fulfillRes?.product_id) {
        await invalidateProductCaches([fulfillRes.product_id]);
      }

      await markProcessed();
      return NextResponse.json({ message: 'Order payment processed successfully' }, { status: 200 });
    }

    await markProcessed();
    return NextResponse.json({ message: 'Event not handled' }, { status: 200 });
  } catch (error) {
    console.error('[Webhook] Error:', error);
    if (eventKey) {
      await adminSupabase
        .from('paystack_webhook_events')
        .update({ status: 'failed', last_error: String(error?.message || error).slice(0, 500) })
        .eq('event_key', eventKey);
    }
    return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 });
  }
}
