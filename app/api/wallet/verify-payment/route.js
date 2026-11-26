import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { verifyTransaction } from '@/lib/paystack';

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

    const reference = typeof body?.reference === 'string' ? body.reference.trim() : '';
    if (!reference) {
      return NextResponse.json({ error: 'Reference is required' }, { status: 400 });
    }

    const verification = await verifyTransaction(reference);
    if (verification?.data?.status !== 'success') {
      return NextResponse.json({
        success: false,
        message: 'Payment not successful',
        status: verification?.data?.status,
      });
    }

    const paidCurrency = (verification.data.currency || '').toUpperCase();
    if (paidCurrency !== 'GHS') {
      return NextResponse.json({ success: false, message: 'Payment currency must be GHS' }, { status: 400 });
    }

    const isWalletDeposit = reference.startsWith('wdp_') || reference.startsWith('wallet_dep_');
    if (!isWalletDeposit) {
      return NextResponse.json({ success: false, message: 'Not a wallet deposit' }, { status: 400 });
    }

    let metadata = verification.data.metadata || {};
    if (typeof metadata === 'string') {
      try {
        metadata = JSON.parse(metadata);
      } catch {
        metadata = {};
      }
    }

    const metaUserId =
      metadata.user_id ||
      (Array.isArray(metadata.custom_fields)
        ? metadata.custom_fields.find((f) => f.variable_name === 'user_id')?.value
        : null);

    const adminSupabase = createServiceRoleClient();
    const { data: userProfile } = await adminSupabase
      .from('profiles')
      .select('email')
      .eq('id', userId)
      .maybeSingle();

    const customerEmail = verification.data.customer?.email;
    const isOwner =
      metaUserId === userId ||
      reference.startsWith(`wdp_${userId}_`) ||
      (customerEmail && userProfile?.email && customerEmail.toLowerCase() === userProfile.email.toLowerCase());

    if (!isOwner) {
      return NextResponse.json(
        { success: false, message: 'This payment does not belong to your account' },
        { status: 403 }
      );
    }

    const amount = Number(verification.data.amount || 0) / 100;
    const { data: depRes, error: depErr } = await adminSupabase.rpc('execute_wallet_deposit', {
      p_user_id: userId,
      p_amount: amount,
      p_reference: reference,
      p_description: 'Wallet Deposit via Paystack (Verify)',
    });

    if (depErr) {
      throw new Error(depErr.message);
    }

    return NextResponse.json({
      success: true,
      message: depRes?.already_processed ? 'Already processed' : 'Deposit processed successfully',
      balance: depRes?.balance ?? 0,
      amount,
    });
  } catch (error) {
    console.error('[Wallet Verify] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
