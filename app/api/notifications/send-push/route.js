import crypto from 'crypto';
import { triggerPushNotification } from '@/lib/notifications';
import { createClient } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { isValidUuid } from '@/lib/pagination';
import { NextResponse } from 'next/server';

function constantTimeMatch(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function POST(req) {
  try {
    const internalSecret = req.headers.get('x-internal-secret') || '';
    const expectedSecret = process.env.INTERNAL_PUSH_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
    const isValidSecret = constantTimeMatch(internalSecret, expectedSecret);

    let user = null;
    let supabase = null;
    if (!isValidSecret) {
      supabase = await createClient(req);
      const { data } = await supabase.auth.getUser();
      user = data?.user || null;

      if (!user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }

      const rl = await enforceRateLimit(req, 'mutation', { userId: user.id });
      if (!rl.allowed) return rl.response;
    }

    const body = await req.json().catch(() => ({}));
    const { user_id, sender_id, title, message, related_order_id, type, url, data, force } = body;

    if (!isValidUuid(user_id) || typeof title !== 'string' || typeof message !== 'string' || !title.trim() || !message.trim()) {
      return NextResponse.json({ error: 'Missing or invalid parameters: user_id, title, message' }, { status: 400 });
    }

    if (sender_id && !isValidUuid(sender_id)) {
      return NextResponse.json({ error: 'Invalid sender_id' }, { status: 400 });
    }

    // If calling as normal user, check if they are admin or sending to themselves
    if (user && !isValidSecret) {
      if (user.id !== user_id) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('is_admin')
          .eq('id', user.id)
          .single();

        if (!profile?.is_admin) {
          return NextResponse.json({ error: 'Forbidden: Admin access required to notify other users' }, { status: 403 });
        }
      }
    }

    // Trigger push notification delivery
    const result = await triggerPushNotification(
      user_id,
      title.trim().slice(0, 160),
      message.trim().slice(0, 1000),
      related_order_id || null,
      {
        type: typeof type === 'string' ? type.slice(0, 32) : 'order',
        senderId: sender_id || (isValidUuid(data?.sender_id) ? data.sender_id : null),
        url: typeof url === 'string' && url.startsWith('/') ? url.slice(0, 300) : null,
        data: data && typeof data === 'object' ? data : {},
        force: Boolean(force) || Boolean(user && user.id === user_id)
      }
    );

    if (!result.success) {
      return NextResponse.json({
        success: false,
        message: result.message || 'Push delivery failed',
        result
      }, { status: result.total === 0 ? 400 : 500 });
    }

    return NextResponse.json({
      success: true,
      message: result.message || 'Push notification triggered successfully',
      result
    });
  } catch (err) {
    console.error('[Push API] Request error:', err.message);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
