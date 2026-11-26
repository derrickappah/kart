import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { verifyAppCheck } from '@/lib/appCheck';
import { withIdempotency } from '@/lib/idempotency';
import { isValidUuid } from '@/lib/pagination';
import { invalidateProductCaches } from '@/lib/cache';

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(request, 'checkout', { userId });
    if (!rl.allowed) return rl.response;

    const appCheck = await verifyAppCheck(request, { routeTag: 'orders-pay-with-wallet' });
    if (!appCheck.ok) return appCheck.response;

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { productId, quantity = 1 } = body || {};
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
      scope: 'orders:pay-with-wallet',
      userId,
      payload: { productId, quantity: qty },
      handler: async () => {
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

        const { data: rpcResult, error: rpcError } = await adminSupabase.rpc('execute_wallet_payment', {
          p_buyer_id: userId,
          p_product_id: productId,
          p_quantity: qty,
          p_fee_percent: feePercent,
          p_fee_fixed: feeFixed,
          p_marketplace_fee: marketplaceFee,
        });

        if (rpcError) {
          return NextResponse.json({ error: rpcError.message || 'Wallet payment failed' }, { status: 400 });
        }

        if (!rpcResult?.success) {
          return NextResponse.json({ error: 'Wallet payment could not be completed' }, { status: 400 });
        }

        await invalidateProductCaches([productId]);

        return NextResponse.json({
          success: true,
          orderId: rpcResult.order_id,
          message: 'Purchase completed successfully',
        });
      },
    });
  } catch (error) {
    console.error('Wallet payment error:', error);
    return NextResponse.json({ error: error.message || 'Failed to process payment' }, { status: 500 });
  }
}
