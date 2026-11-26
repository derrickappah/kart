import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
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
    const { data: subscription, error: fetchError } = await adminSupabase
      .from('subscriptions')
      .select('id, status')
      .eq('id', subscriptionId)
      .eq('user_id', userId)
      .maybeSingle();

    if (fetchError || !subscription) {
      return NextResponse.json({ error: 'Subscription not found' }, { status: 404 });
    }

    if (subscription.status?.toLowerCase() !== 'pending') {
      return NextResponse.json(
        { error: `Cannot mark subscription as failed from status: ${subscription.status}` },
        { status: 400 }
      );
    }

    const { data: updated, error: updateError } = await adminSupabase
      .from('subscriptions')
      .update({
        status: 'Cancelled',
        updated_at: new Date().toISOString(),
      })
      .eq('id', subscriptionId)
      .eq('status', 'Pending')
      .select('id')
      .maybeSingle();

    if (updateError) {
      return NextResponse.json({ error: 'Failed to update subscription status' }, { status: 500 });
    }
    if (!updated) {
      return NextResponse.json({ error: 'Subscription was already processed' }, { status: 409 });
    }

    return NextResponse.json({ success: true, message: 'Subscription marked as cancelled' });
  } catch (error) {
    console.error('[Subscription Fail API] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
