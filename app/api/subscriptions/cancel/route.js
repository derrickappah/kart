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

    const { subscriptionId } = body || {};
    if (!subscriptionId || !isValidUuid(subscriptionId)) {
      return NextResponse.json({ error: 'Valid Subscription ID is required' }, { status: 400 });
    }

    const adminSupabase = createServiceRoleClient();
    const { data: subscription, error: subError } = await adminSupabase
      .from('subscriptions')
      .select('id, status, payment_reference')
      .eq('id', subscriptionId)
      .eq('user_id', userId)
      .maybeSingle();

    if (subError || !subscription) {
      return NextResponse.json({ error: 'Subscription not found' }, { status: 404 });
    }

    if (subscription.status === 'Pending' || subscription.status === 'pending') {
      if (subscription.payment_reference) {
        try {
          const check = await verifyTransaction(subscription.payment_reference);
          if (check?.data?.status === 'success') {
            return NextResponse.json(
              { error: 'Payment already completed for this subscription.' },
              { status: 409 }
            );
          }
        } catch {
          // Proceed with cleanup if Paystack tx was never paid
        }
      }

      const { error: deleteError } = await adminSupabase
        .from('subscriptions')
        .delete()
        .eq('id', subscriptionId)
        .eq('status', 'Pending');

      if (deleteError) {
        return NextResponse.json({ error: 'Failed to clear pending subscription' }, { status: 500 });
      }
      return NextResponse.json({ message: 'Pending subscription cleared' });
    }

    if (subscription.status !== 'Active') {
      return NextResponse.json(
        { error: `Cannot cancel subscription with status ${subscription.status}` },
        { status: 400 }
      );
    }

    const { error: updateError } = await adminSupabase
      .from('subscriptions')
      .update({
        auto_renew: false,
        status: 'Cancelled',
        updated_at: new Date().toISOString(),
      })
      .eq('id', subscriptionId)
      .eq('status', 'Active');

    if (updateError) {
      return NextResponse.json({ error: 'Failed to cancel subscription' }, { status: 500 });
    }

    return NextResponse.json({ message: 'Subscription cancelled successfully' });
  } catch (error) {
    console.error('Cancel subscription error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
