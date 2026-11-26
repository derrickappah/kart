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
    const cleanRef = typeof reference === 'string' ? reference.trim() : '';

    if (!subscriptionId && !cleanRef) {
      return NextResponse.json({ error: 'Either subscriptionId or reference is required' }, { status: 400 });
    }
    if (subscriptionId && !isValidUuid(subscriptionId)) {
      return NextResponse.json({ error: 'Invalid subscriptionId' }, { status: 400 });
    }

    const adminSupabase = createServiceRoleClient();
    const { data: profile } = await adminSupabase
      .from('profiles')
      .select('is_admin')
      .eq('id', userId)
      .maybeSingle();
    const isAdmin = Boolean(profile?.is_admin);

    let subscription = null;
    if (subscriptionId) {
      let query = adminSupabase
        .from('subscriptions')
        .select('*, plan:subscription_plans(*)')
        .eq('id', subscriptionId);
      if (!isAdmin) query = query.eq('user_id', userId);
      const { data: sub } = await query.maybeSingle();
      subscription = sub;
    } else if (cleanRef) {
      let query = adminSupabase
        .from('subscriptions')
        .select('*, plan:subscription_plans(*)')
        .eq('payment_reference', cleanRef);
      if (!isAdmin) query = query.eq('user_id', userId);
      const { data: sub } = await query.maybeSingle();
      subscription = sub;
    }

    if (!subscription) {
      return NextResponse.json({ error: 'Subscription not found' }, { status: 404 });
    }

    if (subscription.status === 'Active') {
      return NextResponse.json({
        success: true,
        message: 'Subscription is already active',
        subscription,
      });
    }

    if (!isAdmin && subscription.status !== 'Pending') {
      return NextResponse.json(
        { error: `Cannot activate subscription from status ${subscription.status}` },
        { status: 400 }
      );
    }

    const paymentReference = cleanRef || subscription.payment_reference;
    if (!paymentReference && !isAdmin) {
      return NextResponse.json({ error: 'No payment reference found. Cannot verify payment.' }, { status: 400 });
    }

    if (!isAdmin) {
      const verification = await verifyTransaction(paymentReference);
      if (verification?.data?.status !== 'success') {
        return NextResponse.json({ error: 'Payment not successful.' }, { status: 400 });
      }

      const paidCurrency = (verification.data.currency || '').toUpperCase();
      if (paidCurrency !== 'GHS') {
        return NextResponse.json({ error: 'Payment currency must be GHS' }, { status: 400 });
      }

      const paidAmount = Number(verification.data.amount || 0) / 100;
      const expectedPrice = parseFloat(subscription.plan?.price || 0);
      if (expectedPrice > 0 && Math.abs(paidAmount - expectedPrice) > 0.01) {
        return NextResponse.json({ error: 'Payment amount does not match plan price' }, { status: 400 });
      }

      let metadata = verification.data.metadata || {};
      if (typeof metadata === 'string') {
        try {
          metadata = JSON.parse(metadata);
        } catch {
          metadata = {};
        }
      }

      // Prevent cross-transaction / cross-order reference replay
      const ownsRef =
        (subscription.payment_reference && subscription.payment_reference === paymentReference) ||
        (metadata.subscription_id === subscription.id && metadata.user_id === userId);

      if (!ownsRef) {
        return NextResponse.json({ error: 'Payment reference does not match this subscription.' }, { status: 403 });
      }

      const { data: existingRefSub } = await adminSupabase
        .from('subscriptions')
        .select('id')
        .eq('payment_reference', paymentReference)
        .neq('id', subscription.id)
        .maybeSingle();

      if (existingRefSub) {
        return NextResponse.json({ error: 'Payment reference already used.' }, { status: 409 });
      }
    }

    let updateQuery = adminSupabase
      .from('subscriptions')
      .update({
        status: 'Active',
        updated_at: new Date().toISOString(),
        ...(paymentReference ? { payment_reference: paymentReference } : {}),
      })
      .eq('id', subscription.id);

    if (!isAdmin) {
      updateQuery = updateQuery.eq('status', 'Pending');
    }

    const { data: updatedSubscription, error: updateError } = await updateQuery.select().maybeSingle();
    if (updateError || !updatedSubscription) {
      return NextResponse.json({ error: 'Failed to activate subscription' }, { status: 500 });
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
    console.error('[Manual Activate] Error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
