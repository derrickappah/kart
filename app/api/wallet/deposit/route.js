import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { initializePayment } from '@/lib/paystack';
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

    const appCheck = await verifyAppCheck(request, { routeTag: 'wallet-deposit' });
    if (!appCheck.ok) return appCheck.response;

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const parsedAmount = parseFloat(body?.amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 1 || parsedAmount > 50000) {
      return NextResponse.json({ error: 'Deposit amount must be between GHS 1.00 and GHS 50,000.00' }, { status: 400 });
    }

    const adminSupabase = createServiceRoleClient();

    return withIdempotency({
      request,
      adminSupabase,
      scope: 'wallet:deposit',
      userId,
      payload: { amount: parsedAmount },
      handler: async () => {
        let customerEmail = typeof body?.email === 'string' && body.email.includes('@') ? body.email.trim() : null;
        if (!customerEmail) {
          const { data: profile } = await adminSupabase
            .from('profiles')
            .select('email')
            .eq('id', userId)
            .maybeSingle();
          customerEmail = profile?.email;
        }
        if (!customerEmail) {
          const { data: authUser } = await adminSupabase.auth.admin.getUserById(userId);
          customerEmail = authUser?.user?.email;
        }
        if (!customerEmail) {
          return NextResponse.json({ error: 'Customer email is required for deposit' }, { status: 400 });
        }

        const reference = `wdp_${userId}_${crypto.randomUUID().slice(0, 8)}`;
        const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || request.headers.get('origin') || 'https://www.kart.cx').replace(/\/+$/, '');

        const paymentData = await initializePayment({
          amount: Math.round(parsedAmount * 100) / 100,
          email: customerEmail,
          reference,
          callback_url: `${baseUrl}/dashboard/wallet?ref=${reference}`,
          metadata: {
            type: 'wallet_deposit',
            user_id: userId,
            custom_fields: [
              { display_name: 'Transaction Type', variable_name: 'type', value: 'Wallet Deposit' },
              { display_name: 'User ID', variable_name: 'user_id', value: userId },
            ],
          },
        });

        return NextResponse.json({
          success: true,
          authorization_url: paymentData.data.authorization_url,
          reference: paymentData.data.reference,
        });
      },
    });
  } catch (error) {
    console.error('Wallet deposit initiation error:', error);
    return NextResponse.json({ error: error.message || 'Failed to initiate deposit' }, { status: 500 });
  }
}
