import { requireAdmin } from '@/utils/supabase/server';
import { isValidUuid } from '@/lib/pagination';
import { invalidateProfileCache, invalidateSubscriptionCaches } from '@/lib/cache';
import { NextResponse } from 'next/server';

/**
 * POST /api/admin/subscriptions/update-status
 * Body: { subscriptionId, status }
 * Activates or cancels a subscription. Requires server-verified admin. (BUG-04)
 */
export async function POST(request) {
  const admin = await requireAdmin(request);
  if (!admin.ok) {
    return NextResponse.json({ error: admin.error }, { status: admin.status });
  }
  const { adminSupabase } = admin;

  const body = await request.json().catch(() => ({}));
  const { subscriptionId, status } = body;

  if (!isValidUuid(subscriptionId) || !status) {
    return NextResponse.json({ error: 'Missing valid subscriptionId or status' }, { status: 400 });
  }

  const allowedStatuses = ['Active', 'Cancelled', 'Expired', 'Pending'];
  if (!allowedStatuses.includes(status)) {
    return NextResponse.json({ error: 'Invalid status value' }, { status: 400 });
  }

  const { data: updated, error } = await adminSupabase
    .from('subscriptions')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', subscriptionId)
    .select('id, seller_id')
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: 'Failed to update subscription status' }, { status: 500 });
  }
  if (!updated) {
    return NextResponse.json({ error: 'Subscription not found' }, { status: 404 });
  }

  await Promise.allSettled([
    invalidateSubscriptionCaches(),
    updated.seller_id ? invalidateProfileCache(updated.seller_id) : Promise.resolve(),
  ]);

  return NextResponse.json({ success: true });
}
