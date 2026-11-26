import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { verifyTransaction } from '@/lib/paystack';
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

    const { subscriptionId, reference } = body || {};
    if (!subscriptionId || !isValidUuid(subscriptionId) || !reference || typeof reference !== 'string') {
      return NextResponse.json({ error: 'Valid Subscription ID and reference are required' }, { status: 400 });
    }

    const providedReference = reference.trim();
    const adminSupabase = createServiceRoleClient();

    const { data: subscription, error: subError } = await adminSupabase
      .from('subscriptions')
      .select('*, plan:subscription_plans(*)')
      .eq('id', subscriptionId)
      .eq('user_id', userId)
      .maybeSingle();

    if (subError || !subscription) {
      return NextResponse.json({ error: 'Subscription not found' }, { status: 404 });
    }

    if (subscription.status === 'Active') {
      return NextResponse.json({
        success: true,
        message: 'Subscription already active',
        subscription,
      });
    }

    if (subscription.status !== 'Pending') {
      return NextResponse.json({
        success: false,
        message: `Subscription status is ${subscription.status}`,
        subscription,
      });
    }

    const verification = await verifyTransaction(providedReference);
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

    const paidAmountGHS = Number(verification.data.amount || 0) / 100;
    const expectedPlanPrice = parseFloat(subscription.plan?.price || 0);
    if (expectedPlanPrice > 0 && Math.abs(paidAmountGHS - expectedPlanPrice) > 0.01) {
      return NextResponse.json(
        { success: false, message: 'Payment amount does not match subscription plan price' },
        { status: 400 }
      );
    }

    let metadata = verification.data.metadata || {};
    if (typeof metadata === 'string') {
      try {
        metadata = JSON.parse(metadata);
      } catch {
        metadata = {};
      }
    }

    const storedReference = (subscription.payment_reference || '').trim();
    const refMatches =
      (storedReference && storedReference.toLowerCase() === providedReference.toLowerCase()) ||
      metadata.subscription_id === subscription.id;

    if (!refMatches) {
      return NextResponse.json({ success: false, message: 'Payment reference mismatch' }, { status: 400 });
    }

    const { data: updatedSubscription, error: updateError } = await adminSupabase
      .from('subscriptions')
      .update({
        status: 'Active',
        payment_reference: providedReference,
        updated_at: new Date().toISOString(),
      })
      .eq('id', subscription.id)
      .eq('status', 'Pending')
      .select()
      .maybeSingle();

    if (updateError) {
      return NextResponse.json({ error: 'Failed to update subscription' }, { status: 500 });
    }

    if (!updatedSubscription) {
      const { data: current } = await adminSupabase
        .from('subscriptions')
        .select('*, plan:subscription_plans(*)')
        .eq('id', subscription.id)
        .maybeSingle();
      return NextResponse.json({
        success: current?.status === 'Active',
        message: current?.status === 'Active' ? 'Subscription already active' : 'Subscription could not be activated',
        subscription: current || subscription,
      });
    }

    await adminSupabase.from('notifications').insert({
      user_id: subscription.user_id,
      type: 'SubscriptionActivated',
      title: 'Subscription Activated',
      message: 'Your subscription has been activated successfully!',
    });

    return NextResponse.json({
      success: true,
      message: 'Subscription activated successfully',
      subscription: updatedSubscription,
    });
  } catch (error) {
    console.error('[Verify] Subscription verification error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
