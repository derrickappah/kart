import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { initializePayment } from '@/lib/paystack';
import { enforceRateLimit } from '@/lib/rateLimit';
import { verifyAppCheck } from '@/lib/appCheck';
import { withIdempotency } from '@/lib/idempotency';
import { isValidUuid } from '@/lib/pagination';

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(request, 'checkout', { userId });
    if (!rl.allowed) return rl.response;

    const appCheck = await verifyAppCheck(request, { routeTag: 'orders-create' });
    if (!appCheck.ok) return appCheck.response;

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { productId, quantity = 1, isApp } = body || {};
    if (!productId || !isValidUuid(productId)) {
      return NextResponse.json({ error: 'Valid Product ID is required' }, { status: 400 });
    }

    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
      return NextResponse.json({ error: 'Quantity must be an integer between 1 and 100' }, { status: 400 });
    }

    const adminSupabase = createServiceRoleClient();

    return withIdempotency({
      request,
      adminSupabase,
      scope: 'orders:create',
      userId,
      payload: { productId, quantity: qty, isApp: Boolean(isApp) },
      handler: async () => {
        const { data: product, error: prodErr } = await adminSupabase
          .from('products')
          .select('id, seller_id, title, price, status, stock_quantity')
          .eq('id', productId)
          .maybeSingle();

        if (prodErr || !product) {
          return NextResponse.json({ error: 'Product not found' }, { status: 404 });
        }

        if (product.status !== 'Active' && product.status !== 'active') {
          return NextResponse.json({ error: 'Product is not available' }, { status: 400 });
        }

        if (product.seller_id === userId) {
          return NextResponse.json({ error: 'You cannot buy your own product' }, { status: 400 });
        }

        if (product.stock_quantity !== null && product.stock_quantity < qty) {
          return NextResponse.json({ error: 'Insufficient stock' }, { status: 400 });
        }

        const unitPrice = parseFloat(product.price);
        if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
          return NextResponse.json({ error: 'Invalid product price' }, { status: 400 });
        }

        const { data: settings } = await adminSupabase
          .from('platform_settings')
          .select('key, value')
          .in('key', ['transaction_fee_percent', 'transaction_fee_fixed', 'marketplace_service_fee']);

        const getParam = (key, fallback) => {
          const setting = settings?.find((s) => s.key === key);
          if (!setting) return fallback;
          const val = typeof setting.value === 'number' ? setting.value : parseFloat(setting.value);
          return Number.isFinite(val) ? val : fallback;
        };

        const feePercent = getParam('transaction_fee_percent', 3);
        const feeFixed = getParam('transaction_fee_fixed', 1);
        const marketplaceFee = getParam('marketplace_service_fee', 0);

        const subtotal = Math.round(unitPrice * qty * 100) / 100;
        const percentageFee = Math.round(((subtotal * feePercent) / 100) * 100) / 100;
        const totalAmount = Math.round((subtotal + marketplaceFee) * 100) / 100;
        const sellerPayoutAmount = Math.max(0, Math.round((subtotal - percentageFee - feeFixed) * 100) / 100);
        const platformFeeTotal = Math.round((totalAmount - sellerPayoutAmount) * 100) / 100;

        const { data: order, error: orderError } = await adminSupabase
          .from('orders')
          .insert({
            buyer_id: userId,
            seller_id: product.seller_id,
            product_id: productId,
            quantity: qty,
            unit_price: unitPrice,
            total_amount: totalAmount,
            platform_fee_percentage: feePercent,
            platform_fee_fixed: feeFixed + marketplaceFee,
            platform_fee_total: platformFeeTotal,
            seller_payout_amount: sellerPayoutAmount,
            status: 'Pending',
            currency: 'GHS',
            payment_method: 'Paystack',
          })
          .select()
          .single();

        if (orderError) {
          console.error('Order Error:', orderError);
          return NextResponse.json({ error: 'Failed to create order' }, { status: 500 });
        }

        const { data: buyerProfile } = await adminSupabase
          .from('profiles')
          .select('email')
          .eq('id', userId)
          .maybeSingle();

        const { data: authUser } = !buyerProfile?.email
          ? await adminSupabase.auth.admin.getUserById(userId)
          : { data: null };

        const buyerEmail = buyerProfile?.email || authUser?.user?.email;
        if (!buyerEmail) {
          await adminSupabase.from('orders').update({ status: 'Cancelled' }).eq('id', order.id);
          return NextResponse.json({ error: 'Account email is required to checkout' }, { status: 400 });
        }

        const reference = `order_${order.id}_${crypto.randomBytes(4).toString('hex')}`;
        const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || request.headers.get('origin') || 'https://www.kart.cx').replace(/\/+$/, '');
        const callbackUrl = isApp
          ? `${baseUrl}/api/payment-redirect?path=checkout-success&orderId=${order.id}`
          : `${baseUrl}/dashboard/orders/${order.id}`;

        let paymentData;
        try {
          paymentData = await initializePayment({
            amount: totalAmount,
            email: buyerEmail,
            reference,
            callback_url: callbackUrl,
            metadata: {
              order_id: order.id,
              buyer_id: userId,
              product_id: productId,
            },
          });
        } catch (payErr) {
          await adminSupabase.from('orders').update({ status: 'Cancelled' }).eq('id', order.id);
          throw payErr;
        }

        const { error: refErr } = await adminSupabase
          .from('orders')
          .update({ payment_reference: reference })
          .eq('id', order.id);

        if (refErr) {
          throw new Error('Failed to store order payment reference');
        }

        await adminSupabase.from('order_status_history').insert({
          order_id: order.id,
          new_status: 'Pending',
          changed_by: userId,
          notes: 'Order initiated via Paystack',
        });

        return NextResponse.json({
          success: true,
          order: { id: order.id, total_amount: totalAmount },
          payment: {
            authorization_url: paymentData.data.authorization_url,
            reference: paymentData.data.reference,
          },
        });
      },
    });
  } catch (error) {
    console.error('Order creation error:', error);
    return NextResponse.json(
      { error: error.message || 'An unexpected error occurred' },
      { status: 500 }
    );
  }
}
