import webpush from 'web-push';
import { createClient } from '@supabase/supabase-js';

const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;
const vapidSubject = process.env.VAPID_SUBJECT || 'mailto:support@kart.cx';

if (vapidPublicKey && vapidPrivateKey) {
  try {
    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  } catch (e) {
    console.error('[Push] Error configuring VAPID details:', e.message);
  }
}

let firebaseAdmin = null;
let firebaseMessaging = null;

async function getFirebaseMessaging() {
  if (firebaseMessaging) return firebaseMessaging;

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  let privateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (!projectId || !clientEmail || !privateKey) {
    return null;
  }

  try {
    const admin = await import('firebase-admin');
    firebaseAdmin = admin.default || admin;

    if (privateKey.includes('\\n')) {
      privateKey = privateKey.replace(/\\n/g, '\n');
    }

    if (!firebaseAdmin.apps.length) {
      firebaseAdmin.initializeApp({
        credential: firebaseAdmin.credential.cert({
          projectId,
          clientEmail,
          privateKey,
        }),
      });
    }

    firebaseMessaging = firebaseAdmin.messaging();
    return firebaseMessaging;
  } catch (err) {
    console.warn('[Push] Firebase Admin initialization failed:', err.message);
    return null;
  }
}

function safeJsonParse(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Dispatch Web Push and batched FCM HTTP v1 notifications for a user.
 */
export async function triggerPushNotification(userId, title, message, relatedOrderId = null, options = {}) {
  const result = {
    success: false,
    delivered: 0,
    failed: 0,
    total: 0,
    message: '',
    errors: [],
  };

  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !supabaseServiceKey) {
      result.message = 'Missing Supabase credentials on server';
      result.errors.push(result.message);
      return result;
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // 0. Respect user_blocks
    const senderId = options.senderId || options.data?.sender_id || null;
    if (senderId && senderId !== userId) {
      const { data: blockRow, error: blockErr } = await supabase
        .from('user_blocks')
        .select('id')
        .eq('blocker_id', userId)
        .eq('blocked_id', senderId)
        .maybeSingle();

      if (!blockErr && blockRow) {
        result.message = 'Skipped push notification because recipient has blocked sender';
        return result;
      }
    }

    // 1. Fetch profile preferences
    const { data: profile } = await supabase
      .from('profiles')
      .select('notification_prefs')
      .eq('id', userId)
      .maybeSingle();

    const prefs = profile?.notification_prefs || {};
    const notificationType = options.type || 'order';

    if (!options.force) {
      if (notificationType === 'order' && prefs.push_orders === false) {
        result.message = 'User has disabled order push notifications in settings';
        return result;
      }
      if (notificationType === 'message' && prefs.push_messages === false) {
        result.message = 'User has disabled message push notifications in settings';
        return result;
      }
      if (notificationType === 'promotion' && prefs.push_promotions === false) {
        result.message = 'User has disabled promotional push notifications in settings';
        return result;
      }
    }

    // 2. Fetch active device subscriptions (bounded)
    const { data: dbSubscriptions } = await supabase
      .from('push_subscriptions')
      .select('id, token_type, platform, token, subscription_data')
      .eq('user_id', userId)
      .eq('is_active', true)
      .limit(50);

    const webSubscriptions = [];
    const fcmTokens = [];

    for (const row of dbSubscriptions || []) {
      if (row.token_type === 'fcm' && row.token) {
        fcmTokens.push({ id: row.id, token: row.token, platform: row.platform });
      } else if (row.token_type === 'web' && row.subscription_data) {
        const subData = safeJsonParse(row.subscription_data);
        if (subData?.endpoint) {
          webSubscriptions.push({ id: row.id, sub: subData });
        }
      }
    }

    const usedLegacyFallback = webSubscriptions.length === 0 && Array.isArray(prefs.web_push_subscriptions);
    if (usedLegacyFallback) {
      prefs.web_push_subscriptions.slice(0, 20).forEach((sub, idx) => {
        const subData = safeJsonParse(sub);
        if (subData?.endpoint) {
          webSubscriptions.push({ id: `legacy-${idx}`, sub: subData });
        }
      });
    }

    result.total = webSubscriptions.length + fcmTokens.length;
    if (result.total === 0) {
      result.message = 'No active push notification devices or subscriptions registered for this user.';
      return result;
    }

    const targetUrl =
      options.url || (relatedOrderId ? `/dashboard/orders/${relatedOrderId}` : '/dashboard/notifications');
    const notificationIcon = options.icon || options.avatarUrl || '/icon.png';
    const notificationImage = options.image || undefined;

    // 3. Dispatch Web Push concurrently (bounded)
    if (webSubscriptions.length > 0) {
      if (!vapidPublicKey || !vapidPrivateKey) {
        result.errors.push('VAPID keys not configured');
        result.failed += webSubscriptions.length;
      } else {
        const payload = JSON.stringify({
          title,
          body: message,
          icon: notificationIcon,
          badge: '/icon.png',
          image: notificationImage,
          data: {
            url: targetUrl,
            type: notificationType,
            avatarUrl: options.avatarUrl || (notificationIcon !== '/icon.png' ? notificationIcon : null),
            relatedOrderId: relatedOrderId || null,
            ...(options.data || {}),
          },
        });

        const invalidSubIds = [];
        const validLegacySubs = [];

        const settled = await Promise.allSettled(
          webSubscriptions.map((item) => webpush.sendNotification(item.sub, payload, { timeout: 5000 }))
        );

        settled.forEach((outcome, idx) => {
          const item = webSubscriptions[idx];
          if (outcome.status === 'fulfilled') {
            result.delivered += 1;
            if (typeof item.id === 'string' && item.id.startsWith('legacy-')) {
              validLegacySubs.push(item.sub);
            }
          } else {
            const err = outcome.reason;
            result.failed += 1;
            result.errors.push(`WebPush Error (${err?.statusCode || 'unknown'}): ${err?.message || 'failed'}`);
            if (err?.statusCode === 404 || err?.statusCode === 410) {
              if (typeof item.id === 'string' && !item.id.startsWith('legacy-')) {
                invalidSubIds.push(item.id);
              }
            } else if (typeof item.id === 'string' && item.id.startsWith('legacy-')) {
              validLegacySubs.push(item.sub);
            }
          }
        });

        if (invalidSubIds.length > 0) {
          await supabase.from('push_subscriptions').update({ is_active: false }).in('id', invalidSubIds);
        }

        if (
          usedLegacyFallback &&
          Array.isArray(prefs.web_push_subscriptions) &&
          validLegacySubs.length !== prefs.web_push_subscriptions.length
        ) {
          await supabase
            .from('profiles')
            .update({
              notification_prefs: {
                ...prefs,
                web_push_subscriptions: validLegacySubs,
              },
            })
            .eq('id', userId);
        }
      }
    }

    // 4. Batched FCM HTTP v1 Dispatch (`sendEach` multiplexes up to 500 tokens per call)
    if (fcmTokens.length > 0) {
      const messaging = await getFirebaseMessaging();
      if (messaging) {
        const invalidTokenIds = [];
        const channelId = notificationType === 'message' ? 'kart_messages' : 'kart_default_channel';
        const messages = fcmTokens.map((item) => ({
          token: item.token,
          notification: {
            title,
            body: message,
            ...(notificationIcon && notificationIcon.startsWith('http') ? { imageUrl: notificationIcon } : {}),
          },
          data: {
            url: targetUrl,
            type: notificationType,
            avatarUrl: options.avatarUrl || notificationIcon || '',
            relatedOrderId: relatedOrderId ? String(relatedOrderId) : '',
          },
          android: {
            priority: 'high',
            notification: {
              channelId,
              icon: 'ic_stat_name',
              color: '#00C805',
              ...(notificationIcon && notificationIcon.startsWith('http') ? { imageUrl: notificationIcon } : {}),
            },
          },
          apns: {
            payload: {
              aps: {
                sound: 'default',
                badge: 1,
              },
            },
            fcm_options: {
              ...(notificationIcon && notificationIcon.startsWith('http') ? { image: notificationIcon } : {}),
            },
          },
        }));

        if (typeof messaging.sendEach === 'function') {
          const batchRes = await messaging.sendEach(messages);
          batchRes.responses.forEach((resp, idx) => {
            if (resp.success) {
              result.delivered += 1;
            } else {
              result.failed += 1;
              const code = resp.error?.code;
              result.errors.push(`FCM Error: ${resp.error?.message || code || 'unknown'}`);
              if (
                code === 'messaging/registration-token-not-registered' ||
                code === 'messaging/invalid-registration-token' ||
                code === 'messaging/invalid-argument'
              ) {
                invalidTokenIds.push(fcmTokens[idx].id);
              }
            }
          });
        } else {
          for (let i = 0; i < messages.length; i++) {
            try {
              await messaging.send(messages[i]);
              result.delivered += 1;
            } catch (err) {
              result.failed += 1;
              result.errors.push(`FCM Error: ${err.message}`);
              if (
                err.code === 'messaging/registration-token-not-registered' ||
                err.code === 'messaging/invalid-registration-token' ||
                err.code === 'messaging/invalid-argument'
              ) {
                invalidTokenIds.push(fcmTokens[i].id);
              }
            }
          }
        }

        if (invalidTokenIds.length > 0) {
          await supabase.from('push_subscriptions').update({ is_active: false }).in('id', invalidTokenIds);
        }
      } else {
        result.errors.push('Firebase Admin credentials not configured for mobile push delivery');
      }
    }

    result.success = result.delivered > 0;
    result.message =
      result.delivered > 0
        ? `Notification delivered to ${result.delivered} device(s)`
        : `Failed to deliver notification. ${result.errors.join('; ')}`;

    return result;
  } catch (err) {
    result.errors.push(`Internal error: ${err.message}`);
    result.message = `Push dispatch exception: ${err.message}`;
    return result;
  }
}

export async function createNotification(
  supabase,
  { userId, type, title, message, relatedOrderId = null, options = {}, data: extraData = null }
) {
  const insertPayload = {
    user_id: userId,
    type,
    title,
    message,
    related_order_id: relatedOrderId,
    is_read: false,
  };

  const { data, error } = await supabase
    .from('notifications')
    .insert(insertPayload)
    .select()
    .single();

  if (error) {
    console.error('[Notifications] Error creating notification:', error);
    throw error;
  }

  // When OUTBOX_PUSH_ONLY=true, trg_notifications_outbox handles durable push dispatch asynchronously.
  if (process.env.OUTBOX_PUSH_ONLY !== 'true') {
    triggerPushNotification(userId, title, message, relatedOrderId, {
      type,
      ...(options || {}),
      data: {
        ...(options?.data || {}),
        ...(extraData || {}),
      },
    }).catch((err) => {
      console.error('[Notifications] Failed to trigger push notification:', err.message);
    });
  }

  return data;
}

export async function createNotifications(supabase, notifications) {
  const { data, error } = await supabase
    .from('notifications')
    .insert(
      notifications.map((n) => ({
        user_id: n.userId,
        type: n.type,
        title: n.title,
        message: n.message,
        related_order_id: n.relatedOrderId || null,
        is_read: false,
      }))
    )
    .select();

  if (error) {
    console.error('[Notifications] Error creating notifications:', error);
    throw error;
  }

  if (process.env.OUTBOX_PUSH_ONLY !== 'true') {
    notifications.forEach((n) => {
      triggerPushNotification(n.userId, n.title, n.message, n.relatedOrderId, {
        type: n.type,
        ...(n.options || {}),
      }).catch((err) => {
        console.error('[Notifications] Failed to trigger push notification:', err.message);
      });
    });
  }

  return data;
}

export async function markNotificationAsRead(supabase, notificationId, userId) {
  const { data, error } = await supabase
    .from('notifications')
    .update({ is_read: true })
    .eq('id', notificationId)
    .eq('user_id', userId)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function markAllNotificationsAsRead(supabase, userId) {
  const { error } = await supabase
    .from('notifications')
    .update({ is_read: true })
    .eq('user_id', userId)
    .eq('is_read', false);

  if (error) throw error;
  return { success: true };
}

export async function getUnreadCount(supabase, userId) {
  const { count, error } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('is_read', false);

  if (error) return 0;
  return count || 0;
}

export async function deleteNotification(supabase, notificationId, userId) {
  const { error } = await supabase
    .from('notifications')
    .delete()
    .eq('id', notificationId)
    .eq('user_id', userId);

  if (error) throw error;
  return { success: true };
}
