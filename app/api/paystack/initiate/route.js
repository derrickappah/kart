import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { initializePayment } from '@/lib/paystack';
import { enforceRateLimit } from '@/lib/rateLimit';
import { withIdempotency } from '@/lib/idempotency';
import { isValidUuid } from '@/lib/pagination';

function sanitizeCallbackUrl(rawCallback, orderId, baseUrl) {
  if (!rawCallback || typeof rawCallback !== 'string') {
    return `${baseUrl}/dashboard/orders/${orderId}`;
  }
  try {
    const parsed = new URL(rawCallback, baseUrl);
    const allowedOrigin = new URL(baseUrl).origin;
    if (parsed.origin === allowedOrigin) {
      return parsed.toString();
    }
  } catch {
    // ignore invalid URL
  }
  return `${baseUrl}/dashboard/orders/${orderId}`;
}

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(request, 'checkout', { userId });
    if (!rl.allowed) return rl.response;

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { orderId, email, callbackUrl, isApp } = body || {};
    if (!orderId || !isValidUuid(orderId)) {
      return NextResponse.json({ error: 'Valid orderId is required' }, { status: 400 });
    }

    const adminSupabase = createServiceRoleClient();

    return withIdempotency({
      request,
      adminSupabase,
      scope: 'paystack:initiate',
      userId,
      payload: { orderId, isApp: Boolean(isApp) },
      handler: async () => {
        const { data: order, error: orderError } = await adminSupabase
          .from('orders')
          .select('id, buyer_id, total_amount, status, buyer:profiles!orders_buyer_id_profiles_fkey(email)')
          .eq('id', orderId)
          .eq('buyer_id', userId)
          .maybeSingle();

        if (orderError || !order) {
          return NextResponse.json({ error: 'Order not found' }, { status: 404 });
        }

        if (order.status !== 'Pending') {
          return NextResponse.json({ error: 'Order is not in pending status' }, { status: 400 });
        }

        // Always trust DB order.total_amount, never client-supplied amount
        const orderAmount = parseFloat(order.total_amount);
        if (!Number.isFinite(orderAmount) || orderAmount <= 0) {
          return NextResponse.json({ error: 'Invalid order total amount' }, { status: 400 });
        }

        const buyerEmail = email || order.buyer?.email;
        if (!buyerEmail) {
          return NextResponse.json({ error: 'Customer email is required' }, { status: 400 });
        }

        const reference = `order_${orderId}_${crypto.randomBytes(4).toString('hex')}`;
        const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || request.headers.get('origin') || 'https://www.kart.cx').replace(/\/+$/, '');
        const resolvedCallback = isApp
          ? `${baseUrl}/api/payment-redirect?path=checkout-success&orderId=${orderId}`
          : sanitizeCallbackUrl(callbackUrl, orderId, baseUrl);

        const paymentData = await initializePayment({
          amount: orderAmount,
          email: buyerEmail,
          reference,
          callback_url: resolvedCallback,
          metadata: {
            order_id: orderId,
            buyer_id: userId,
            custom_fields: [{ display_name: 'Order ID', variable_name: 'order_id', value: orderId }],
          },
        });

        const { error: updateErr } = await adminSupabase
          .from('orders')
          .update({
            payment_reference: reference,
            updated_at: new Date().toISOString(),
          })
          .eq('id', orderId)
          .eq('status', 'Pending');

        if (updateErr) {
          return NextResponse.json({ error: 'Failed to save payment reference' }, { status: 500 });
        }

        return NextResponse.json({
          success: true,
          authorization_url: paymentData.data.authorization_url,
          reference: paymentData.data.reference,
        });
      },
    });
  } catch (error) {
    console.error('Payment initiation error:', error);
    return NextResponse.json({ error: error.message || 'Failed to initiate payment' }, { status: 500 });
  }
}
