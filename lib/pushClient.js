'use client';

// Helper to convert base64 VAPID key to Uint8Array for browser PushManager
export function urlBase64ToUint8Array(base64String) {
  if (!base64String) return new Uint8Array();
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * Check if push notifications are supported on the current platform
 */
export function isPushSupported() {
  if (typeof window === 'undefined') return false;
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/**
 * Get current platform identifier ('web')
 */
export function getPushPlatform() {
  return 'web';
}

/**
 * Check current push notification permission status
 */
export async function getPushPermissionStatus() {
  if (typeof window === 'undefined') return 'denied';

  if ('Notification' in window) {
    return Notification.permission; // 'granted', 'denied', or 'default'
  }

  return 'denied';
}

/**
 * Register device for push notifications (Web)
 * @param {Object} options
 * @returns {Promise<{ success: boolean, token?: string, subscription?: any, error?: string }>}
 */
export async function registerForPushNotifications(options = {}) {
  if (!isPushSupported()) {
    return { success: false, error: 'Push notifications are not supported on this device/browser' };
  }

  // Web Browser Push Registration (VAPID + Service Worker)
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return { success: false, error: 'Push notification permission was denied in browser settings' };
    }

    const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || 'BIFIsOmpTRnvrHcyRMzFEgN2fTfwq7PynLJu32MvNcEnFL80j8622OL7ucNB8_9G6_VKt4T19OOWXhDCSvArKQM';
    const registration = await navigator.serviceWorker.ready;

    // Remove any previous stale subscription before renewing with current VAPID key
    try {
      const existingSub = await registration.pushManager.getSubscription();
      if (existingSub) {
        await existingSub.unsubscribe();
      }
    } catch (cleanErr) {
      console.warn('[PushClient] Subscription refresh warning:', cleanErr);
    }

    // Subscribe with current VAPID public key
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidKey)
    });

    // Register with backend
    const response = await fetch('/api/notifications/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tokenType: 'web',
        platform: 'web',
        subscription: subscription.toJSON(),
        deviceInfo: {
          userAgent: navigator.userAgent,
          platform: navigator.platform || 'web'
        }
      })
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || 'Failed to save subscription to server');
    }

    return { success: true, subscription, platform: 'web' };
  } catch (err) {
    console.error('[PushClient] Web push registration error:', err);
    return { success: false, error: err.message || 'Web push subscription failed' };
  }
}

/**
 * Unregister device from push notifications
 */
export async function unregisterFromPushNotifications() {
  if (!isPushSupported()) return { success: true };

  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();

    if (subscription) {
      await fetch('/api/notifications/subscribe', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: subscription.endpoint })
      });
      await subscription.unsubscribe();
    }
    return { success: true };
  } catch (err) {
    console.error('[PushClient] Unregister web push error:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Check if the current device is currently subscribed
 */
export async function checkDevicePushSubscription() {
  if (!isPushSupported()) return false;

  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    return !!subscription;
  } catch (err) {
    return false;
  }
}
