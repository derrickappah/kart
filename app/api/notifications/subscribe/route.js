import { createClient, createServiceRoleClient } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { NextResponse } from 'next/server';

const TRUSTED_WEB_PUSH_HOSTS = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
];

function isTrustedWebPushEndpoint(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 2048) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      TRUSTED_WEB_PUSH_HOSTS.includes(host) ||
      host.endsWith('.notify.windows.com') ||
      host.endsWith('.push.apple.com') ||
      host.endsWith('.push.services.mozilla.com')
    );
  } catch {
    return false;
  }
}

function sanitizeDeviceInfo(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  try {
    const json = JSON.stringify(raw);
    if (json.length > 2048) return { truncated: true };
    return raw;
  } catch {
    return {};
  }
}

export async function POST(req) {
  try {
    const supabase = await createClient(req);
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(req, 'mutation', { userId: user.id });
    if (!rl.allowed) return rl.response;

    const body = await req.json().catch(() => ({}));
    const tokenType = body.tokenType || (body.subscription ? 'web' : null);
    const platform = typeof body.platform === 'string'
      ? body.platform.trim().slice(0, 32)
      : (tokenType === 'fcm' ? 'android' : 'web');
    const deviceInfo = sanitizeDeviceInfo(body.deviceInfo);

    if (!tokenType) {
      return NextResponse.json({ error: 'Invalid subscription payload: tokenType is required' }, { status: 400 });
    }

    let token = '';
    let subscriptionData = {};

    if (tokenType === 'web') {
      const subscription = body.subscription;
      if (!subscription || !isTrustedWebPushEndpoint(subscription.endpoint)) {
        return NextResponse.json({ error: 'Invalid or untrusted web push endpoint' }, { status: 400 });
      }
      token = subscription.endpoint;
      subscriptionData = {
        endpoint: subscription.endpoint,
        expirationTime: subscription.expirationTime ?? null,
        keys: subscription.keys && typeof subscription.keys === 'object' ? {
          p256dh: typeof subscription.keys.p256dh === 'string' ? subscription.keys.p256dh.slice(0, 512) : undefined,
          auth: typeof subscription.keys.auth === 'string' ? subscription.keys.auth.slice(0, 256) : undefined,
        } : undefined,
      };
    } else if (tokenType === 'fcm') {
      token = typeof body.token === 'string' ? body.token.trim() : '';
      if (!token || token.length > 512) {
        return NextResponse.json({ error: 'Invalid or missing FCM token' }, { status: 400 });
      }
      subscriptionData = { fcmToken: token };
    } else {
      return NextResponse.json({ error: `Unsupported token type: ${tokenType}` }, { status: 400 });
    }

    const adminClient = createServiceRoleClient();

    // 1. Upsert into push_subscriptions table
    const { error: dbError } = await adminClient
      .from('push_subscriptions')
      .upsert(
        {
          user_id: user.id,
          token_type: tokenType,
          platform,
          token,
          subscription_data: subscriptionData,
          device_info: deviceInfo,
          is_active: true,
          updated_at: new Date().toISOString()
        },
        { onConflict: 'user_id, token' }
      );

    if (dbError) {
      console.error('[Subscribe API] Database upsert error:', dbError.message);
      return NextResponse.json({ error: 'Failed to register push subscription' }, { status: 500 });
    }

    // 2. Also keep profiles.notification_prefs updated for backward compatibility
    try {
      if (tokenType === 'web') {
        const { data: profile } = await adminClient
          .from('profiles')
          .select('notification_prefs')
          .eq('id', user.id)
          .maybeSingle();

        const prefs = profile?.notification_prefs || {
          push_orders: true,
          push_messages: true,
          push_promotions: false,
          email_weekly: true
        };

        const subs = Array.isArray(prefs.web_push_subscriptions) ? prefs.web_push_subscriptions : [];
        const newSubs = subs.filter(s => s?.endpoint !== token).slice(-9);
        newSubs.push(subscriptionData);

        await adminClient
          .from('profiles')
          .update({
            notification_prefs: {
              ...prefs,
              web_push_subscriptions: newSubs
            }
          })
          .eq('id', user.id);
      }
    } catch (err) {
      console.error('[Subscribe API] Backward compatibility update error:', err.message);
    }

    return NextResponse.json({
      success: true,
      message: 'Push subscription registered successfully',
      platform,
      tokenType
    });
  } catch (err) {
    console.error('[Subscribe API] Handler error:', err.message);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

export async function DELETE(req) {
  try {
    const supabase = await createClient(req);
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(req, 'mutation', { userId: user.id });
    if (!rl.allowed) return rl.response;

    const body = await req.json().catch(() => ({}));
    const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim().slice(0, 2048) : '';
    const token = typeof body?.token === 'string' ? body.token.trim().slice(0, 2048) : '';
    const platform = typeof body?.platform === 'string' ? body.platform.trim().slice(0, 32) : '';
    const removeAllForDevice = Boolean(body?.removeAllForDevice);

    const targetToken = token || endpoint;
    const adminClient = createServiceRoleClient();

    // 1. Deactivate / remove in push_subscriptions
    if (targetToken) {
      await adminClient
        .from('push_subscriptions')
        .update({ is_active: false })
        .eq('user_id', user.id)
        .eq('token', targetToken);
    } else if (removeAllForDevice && platform) {
      await adminClient
        .from('push_subscriptions')
        .update({ is_active: false })
        .eq('user_id', user.id)
        .eq('platform', platform);
    }

    // 2. Cleanup legacy profiles.notification_prefs if web endpoint was provided
    if (endpoint) {
      try {
        const { data: profile } = await adminClient
          .from('profiles')
          .select('notification_prefs')
          .eq('id', user.id)
          .maybeSingle();

        const prefs = profile?.notification_prefs || {};
        const subs = Array.isArray(prefs.web_push_subscriptions) ? prefs.web_push_subscriptions : [];
        const newSubs = subs.filter(s => s?.endpoint !== endpoint);

        await adminClient
          .from('profiles')
          .update({
            notification_prefs: {
              ...prefs,
              web_push_subscriptions: newSubs
            }
          })
          .eq('id', user.id);
      } catch (err) {
        console.error('[Unsubscribe API] Profile cleanup error:', err.message);
      }
    }

    return NextResponse.json({ success: true, message: 'Subscription deactivated successfully' });
  } catch (err) {
    console.error('[Unsubscribe API] Error:', err.message);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
