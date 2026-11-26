import { createClient, createServiceRoleClient } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { isValidUuid } from '@/lib/pagination';
import { NextResponse } from 'next/server';

export async function POST(req) {
  try {
    const supabase = await createClient(req);
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(req, 'mutation', { userId: user.id });
    if (!rl.allowed) return rl.response;

    const body = await req.json().catch(() => ({}));
    const rawIds = Array.isArray(body?.ids)
      ? body.ids
      : [body.id || body.notificationId].filter(Boolean);

    if (rawIds.length === 0 || rawIds.length > 100) {
      return NextResponse.json({ error: 'Valid notification ID (or up to 100 IDs) is required' }, { status: 400 });
    }

    if (!rawIds.every((id) => isValidUuid(id))) {
      return NextResponse.json({ error: 'Invalid notification ID format' }, { status: 400 });
    }

    const adminClient = createServiceRoleClient();

    const query = adminClient
      .from('notifications')
      .delete()
      .eq('user_id', user.id);

    const { error: deleteError } = rawIds.length === 1
      ? await query.eq('id', rawIds[0])
      : await query.in('id', rawIds);

    if (deleteError) {
      console.error('[Delete Notification API] Database error:', deleteError.message);
      return NextResponse.json({ error: 'Failed to delete notification' }, { status: 500 });
    }

    return NextResponse.json({ success: true, message: 'Notification deleted successfully' });
  } catch (err) {
    console.error('[Delete Notification API] Server error:', err.message);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
