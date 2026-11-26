import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { verifyAppCheck } from '@/lib/appCheck';
import { withIdempotency } from '@/lib/idempotency';

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(request, 'checkout', { userId });
    if (!rl.allowed) return rl.response;

    const appCheck = await verifyAppCheck(request, { routeTag: 'wallet-withdraw' });
    if (!appCheck.ok) return appCheck.response;

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { amount, method = 'bank', details = {} } = body || {};
    const withdrawAmount = parseFloat(amount);

    if (!Number.isFinite(withdrawAmount) || withdrawAmount <= 0 || withdrawAmount > 50000) {
      return NextResponse.json({ error: 'Invalid withdrawal amount' }, { status: 400 });
    }

    const normalizedMethod = String(method || 'bank').trim().toLowerCase();
    if (!['bank', 'momo', 'mobile_money'].includes(normalizedMethod)) {
      return NextResponse.json({ error: 'Invalid payout method' }, { status: 400 });
    }

    const adminSupabase = createServiceRoleClient();

    return withIdempotency({
      request,
      adminSupabase,
      scope: 'wallet:withdraw',
      userId,
      payload: { amount: withdrawAmount, method: normalizedMethod, details },
      handler: async () => {
        const { data: minSetting } = await adminSupabase
          .from('platform_settings')
          .select('value')
          .eq('key', 'min_withdrawal_amount')
          .maybeSingle();

        const minAmount = minSetting?.value ? parseFloat(minSetting.value) : 10;
        if (Number.isFinite(minAmount) && withdrawAmount < minAmount) {
          return NextResponse.json(
            { error: `Minimum withdrawal amount is GHS ${minAmount.toFixed(2)}` },
            { status: 400 }
          );
        }

        const { data: rpcResult, error: rpcError } = await adminSupabase.rpc('execute_wallet_withdrawal', {
          p_user_id: userId,
          p_amount: Math.round(withdrawAmount * 100) / 100,
          p_method: normalizedMethod,
          p_payout_details: details && typeof details === 'object' ? details : {},
        });

        if (rpcError || !rpcResult?.success) {
          return NextResponse.json(
            { error: rpcError?.message || 'Withdrawal request failed' },
            { status: 400 }
          );
        }

        return NextResponse.json({
          success: true,
          withdrawal_request_id: rpcResult.withdrawal_request_id,
          new_balance: rpcResult.new_balance,
          pending_balance: rpcResult.pending_balance,
        });
      },
    });
  } catch (error) {
    console.error('Withdrawal request error:', error);
    return NextResponse.json({ error: error.message || 'Failed to process withdrawal request' }, { status: 500 });
  }
}
