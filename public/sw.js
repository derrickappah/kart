const STATIC_CACHE = 'kart-static-v2';
const IMAGE_CACHE = 'kart-images-v6';
const API_CACHE = 'kart-api-v1';

const PRECACHE_ICON_ASSETS = [
  '/empty-states/wishlist.webp',
  '/empty-states/search.webp',
  '/empty-states/messages.webp',
  '/empty-states/listings.webp',
  '/empty-states/orders.webp',
  '/empty-states/notifications.webp',
  '/empty-states/verification.webp',
  '/empty-states/active-listings.webp',
  '/empty-states/reviews.webp',
  '/empty-states/promotions.webp',
  '/empty-states/wallet.webp',
  '/empty-states/verify-identity.webp',
  '/empty-states/verification-pending.webp',
  '/empty-states/verify-email.webp',
  '/empty-states/offline.webp',
  '/empty-states/offline.webp',
  '/categories/clothing.webp',
  '/categories/electronics.webp',
  '/categories/furniture.webp',
  '/categories/kitchenware.webp',
  '/categories/textbooks.webp',
  '/categories/beauty.webp',
  '/categories/sports.webp',
  '/categories/wellness.webp',
  '/categories/games.webp',
  '/categories/tickets.webp',
  '/categories/instruments.webp',
  '/categories/school.webp',
  '/categories/appliances.webp',
  '/categories/services.webp',
  '/categories/crafts.webp',
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches
      .open(IMAGE_CACHE)
      .then((cache) => Promise.allSettled(PRECACHE_ICON_ASSETS.map((url) => cache.add(url))))
      .finally(() => self.skipWaiting())
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== STATIC_CACHE && key !== IMAGE_CACHE && key !== API_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => clients.claim())
  );
});

self.addEventListener('fetch', function (event) {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Hashed build assets never change: serve straight from cache, fill on miss.
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
    return;
  }

  // Images: show the cached copy instantly, refresh in the background.
  if (request.destination === 'image') {
    event.respondWith(
      caches.open(IMAGE_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const network = fetch(request)
          .then((response) => {
            if (response.ok) cache.put(request, response.clone());
            return response;
          })
          .catch(() => cached || Response.error());
        return cached || network;
      })
    );
    return;
  }

  // Public storefront product feed API: serve cached copy immediately and refresh in background.
  if (url.pathname === '/api/marketplace/products') {
    event.respondWith(
      caches.open(API_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const network = fetch(request)
          .then((response) => {
            if (response.ok) cache.put(request, response.clone());
            return response;
          })
          .catch(() => cached || Response.error());
        return cached || network;
      })
    );
  }

  // Everything else (documents, RSC payloads, API) stays network-first so data
  // never goes stale; HTTP caching already covers the repeat-visit case.
});

self.addEventListener('push', function (event) {
  if (!event.data) return;

  try {
    let data;
    try {
      data = event.data.json();
    } catch {
      data = { title: 'KART Notification', body: event.data.text() };
    }

    const title = data.title || 'KART Notification';
    const notificationIcon = data.icon || data.data?.avatarUrl || data.data?.avatar_url || '/icon.png';

    // Stacking Configuration:
    // Omit 'tag' and 'renotify' so the browser does NOT replace, overwrite, or dismiss older notifications.
    // Every notification will stack independently in the system notification center / tray.
    const options = {
      body: data.body || '',
      icon: notificationIcon,
      badge: data.badge || '/icon.png',
      vibrate: [100, 50, 100],
      data: {
        url: data.data?.url || data.url || '/dashboard/notifications',
        avatarUrl: notificationIcon,
        ...(data.data || {})
      }
    };

    if (data.image) {
      options.image = data.image;
    }

    if (data.actions && Array.isArray(data.actions)) {
      options.actions = data.actions;
    }

    event.waitUntil(self.registration.showNotification(title, options));
  } catch (err) {
    console.error('Error in service worker push handler:', err);
  }
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();

  const clickedAction = event.action;
  const targetUrl = event.notification.data?.url || '/dashboard/notifications';

  if (clickedAction === 'dismiss') {
    return;
  }

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (windowClients) {
      // Check if there is already a window open with this app
      for (let i = 0; i < windowClients.length; i++) {
        const client = windowClients[i];
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          return client.focus().then(() => {
            if ('navigate' in client) {
              return client.navigate(targetUrl);
            }
          });
        }
      }
      // If no window is open, open a new one
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
