'use client';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import EmptyStateIllustration from '@/components/EmptyStateIllustration';
import { useState, useEffect, useRef, useCallback } from 'react';
import { createClient } from '@/utils/supabase/client';
import { useRouter } from 'next/navigation';
import SearchBar from '@/components/SearchBar';
import { formatPrice } from '@/utils/formatters';
import SwipeableNotificationItem from './SwipeableNotificationItem';
import DashboardShellSkeleton from '@/components/dashboard/DashboardShellSkeleton';
import { useSessionUserId } from '@/app/hooks/useSessionUserId';
import { usePersistedSWR } from '@/lib/clientCache';
import { fetchNotificationsBundle } from '@/lib/accountBundles';

// Stable Supabase client – created once per module, never re-created on render.
const supabase = createClient();

/** Map a notification type string to a Lucide icon name */
function getIconForType(type) {
  switch (type?.toLowerCase()) {
    case 'order':
    case 'orderplaced':
    case 'order_placed':
    case 'ordercancelled':
    case 'order_cancelled':
      return 'shopping_bag';
    case 'message':
    case 'newmessage':
    case 'new_message':
    case 'chat':
      return 'chat';
    case 'price_drop':
      return 'trending_down';
    case 'system':
      return 'notifications';
    case 'review':
      return 'star';
    case 'payment':
    case 'paymentreceived':
    case 'payment_received':
    case 'walletdeposit':
    case 'wallet_deposit':
    case 'withdrawalapproved':
    case 'withdrawal_approved':
    case 'withdrawalrejected':
    case 'withdrawal_rejected':
    case 'escrowreleased':
    case 'escrow_released':
      return 'payments';
    case 'shipping':
    case 'itemshipped':
    case 'item_shipped':
    case 'deliveryconfirmed':
    case 'delivery_confirmed':
      return 'local_shipping';
    case 'promotion':
    case 'promotionactivated':
    case 'promotion_activated':
      return 'campaign';
    case 'subscription':
    case 'subscriptionactivated':
    case 'subscription_activated':
      return 'auto_awesome';
    case 'verification':
    case 'verificationapproved':
    case 'verification_approved':
    case 'verificationrejected':
    case 'verification_rejected':
      return 'verified';
    case 'follow':
      return 'person_add';
    default:
      return 'notifications';
  }
}

/** Determine the target page URL to navigate to when a notification is clicked */
function getNotificationUrl(notification) {
  if (!notification) return '/dashboard';

  // 1. Check explicit link/url properties
  if (notification.link) return notification.link;
  if (notification.url) return notification.url;
  if (notification.href) return notification.href;
  if (notification.data?.url) return notification.data.url;
  if (notification.data?.link) return notification.data.link;
  if (notification.data?.href) return notification.data.href;
  if (notification.metadata?.url) return notification.metadata.url;
  if (notification.metadata?.link) return notification.metadata.link;

  // 2. Direct related IDs
  const orderId =
    notification.related_order_id ||
    notification.order_id ||
    notification.data?.order_id ||
    notification.data?.related_order_id ||
    notification.metadata?.order_id ||
    notification.metadata?.related_order_id;

  const conversationId =
    notification.related_conversation_id ||
    notification.conversation_id ||
    notification.data?.conversation_id ||
    notification.data?.related_conversation_id ||
    notification.metadata?.conversation_id;

  const productId =
    notification.product_id ||
    notification.related_product_id ||
    notification.data?.product_id ||
    notification.metadata?.product_id;

  const followerId =
    notification.follower_id ||
    notification.actor_id ||
    notification.sender_id ||
    notification.related_user_id ||
    notification.data?.follower_id ||
    notification.data?.actor_id ||
    notification.data?.sender_id;

  if (orderId) {
    return `/dashboard/orders/${orderId}`;
  }
  if (conversationId) {
    return `/dashboard/messages/${conversationId}`;
  }

  // 3. Type-based routing
  const type = (notification.type || '').toLowerCase();
  switch (type) {
    case 'order':
    case 'orderplaced':
    case 'order_placed':
    case 'ordercancelled':
    case 'order_cancelled':
    case 'itemshipped':
    case 'item_shipped':
    case 'deliveryconfirmed':
    case 'delivery_confirmed':
    case 'refundapproved':
    case 'refund_approved':
    case 'refundrejected':
    case 'refund_rejected':
    case 'shipping':
      return orderId ? `/dashboard/orders/${orderId}` : '/dashboard/orders';

    case 'message':
    case 'newmessage':
    case 'new_message':
    case 'chat':
      return conversationId ? `/dashboard/messages/${conversationId}` : '/dashboard/messages';

    case 'payment':
    case 'paymentreceived':
    case 'payment_received':
    case 'walletdeposit':
    case 'wallet_deposit':
    case 'withdrawalapproved':
    case 'withdrawal_approved':
    case 'withdrawalrejected':
    case 'withdrawal_rejected':
    case 'escrowreleased':
    case 'escrow_released':
      return orderId ? `/dashboard/orders/${orderId}` : '/dashboard/wallet';

    case 'promotion':
    case 'promotionactivated':
    case 'promotion_activated':
      if (orderId) return `/dashboard/orders/${orderId}`;
      if (productId) return `/dashboard/seller/listings/${productId}`;
      return '/dashboard/seller/promotions';

    case 'subscription':
    case 'subscriptionactivated':
    case 'subscription_activated':
      return '/dashboard/seller/promotions';

    case 'verification':
    case 'verificationapproved':
    case 'verification_approved':
    case 'verificationrejected':
    case 'verification_rejected':
      return '/dashboard/seller/verify';

    case 'follow':
      if (followerId) return `/profile/${followerId}`;
      return '/profile';

    case 'review':
      return orderId ? `/dashboard/orders/${orderId}` : '/dashboard/orders';

    case 'price_drop':
      return productId ? `/products/${productId}` : '/dashboard/wishlist';

    case 'accountdeletionrejected':
    case 'account_deletion_rejected':
      return '/dashboard/settings';

    default:
      // Fallback: check if notification message contains a UUID
      if (notification.message) {
        const uuidMatch = notification.message.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
        if (uuidMatch) {
          return `/dashboard/orders/${uuidMatch[0]}`;
        }
      }
      return '/dashboard/orders';
  }
}

/** Human-readable time elapsed since a date string */
function getTimeAgo(dateString) {
  const now  = new Date();
  const past = new Date(dateString);
  const diffInMs   = now - past;
  const diffInMins  = Math.floor(diffInMs / (1000 * 60));
  const diffInHours = Math.floor(diffInMs / (1000 * 60 * 60));
  const diffInDays  = Math.floor(diffInMs / (1000 * 60 * 60 * 24));

  if (diffInMins  <  1)  return 'Just now';
  if (diffInMins  < 60)  return `${diffInMins}m ago`;
  if (diffInHours < 24)  return `${diffInHours}h ago`;
  if (diffInDays  === 1) return 'Yesterday';
  if (diffInDays  <  7)  return `${diffInDays} days ago`;
  // Older: show the actual date
  return past.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const PAGE_SIZE = 20;

export default function NotificationsClient({ initialNotifications, initialUnreadCount }) {
  const router = useRouter();
  const userId = useSessionUserId();
  const { data: fetchedBundle, isBootstrapping } = usePersistedSWR(
    'notifications-bundle',
    initialNotifications !== undefined ? null : userId,
    fetchNotificationsBundle,
    { requireAuth: initialNotifications === undefined }
  );

  const resolvedInitialNotifications = initialNotifications !== undefined
    ? initialNotifications
    : (fetchedBundle?.notifications || []);
  const resolvedInitialUnreadCount = initialUnreadCount !== undefined
    ? initialUnreadCount
    : (fetchedBundle?.unreadCount || 0);

  const [notifications, setNotifications] = useState(resolvedInitialNotifications);
  const [unreadCount, setUnreadCount]     = useState(resolvedInitialUnreadCount);
  const [prevSyncedBundle, setPrevSyncedBundle] = useState(fetchedBundle);
  const [searchQuery, setSearchQuery]     = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [isSearching, setIsSearching]     = useState(false);
  const [openItemId, setOpenItemId]       = useState(null);
  const [loading, setLoading]             = useState(false);
  const [loadingMore, setLoadingMore]     = useState(false);
  const [hasMore, setHasMore]             = useState(resolvedInitialNotifications.length >= PAGE_SIZE);
  const [error, setError]                 = useState(null);
  const [newArrivals, setNewArrivals]     = useState(0); // for aria-live

  if (fetchedBundle !== prevSyncedBundle && fetchedBundle) {
    setPrevSyncedBundle(fetchedBundle);
    setNotifications(fetchedBundle.notifications || []);
    setUnreadCount(fetchedBundle.unreadCount || 0);
    setHasMore((fetchedBundle.notifications || []).length >= PAGE_SIZE);
  }

  useEffect(() => {
    const handleNotificationsSearch = (e) => {
      const q = e.detail?.query ?? '';
      setSearchQuery(q);
    };
    window.addEventListener('kart:notifications-search', handleNotificationsSearch);
    return () => window.removeEventListener('kart:notifications-search', handleNotificationsSearch);
  }, []);
  // Stable ref for the realtime channel so cleanup is reliable regardless of timing
  const channelRef = useRef(null);

  useEffect(() => {
    if (!searchQuery.trim()) {
      setDebouncedQuery('');
      setIsSearching(false);
      return;
    }
    setIsSearching(true);
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery);
      setIsSearching(false);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const filteredNotifications = notifications.filter((notification) => {
    if (!debouncedQuery.trim()) return true;
    const query = debouncedQuery.toLowerCase().trim();
    const titleMatch = notification.title?.toLowerCase().includes(query);
    const messageMatch = notification.message?.toLowerCase().includes(query);
    const typeMatch = notification.type?.toLowerCase().includes(query);
    return titleMatch || messageMatch || typeMatch;
  });

  /* ─── Realtime subscription ─────────────────────────────────────────── */
  useEffect(() => {
    let cancelled = false;

    const setupSubscription = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || cancelled) return;

      const channel = supabase
        .channel('notifications-realtime')
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'notifications',
            filter: `user_id=eq.${user.id}`,
          },
          (payload) => {
            if (!payload.new) return;
            setNotifications((prev) => {
              // Avoid replacing or duplicating if notification with same ID arrives
              if (prev.some((n) => n.id === payload.new.id)) {
                return prev.map((n) => (n.id === payload.new.id ? payload.new : n));
              }
              return [payload.new, ...prev];
            });
            setUnreadCount((prev) => prev + 1);
            setNewArrivals((prev) => prev + 1);
          }
        )
        .on(
          'postgres_changes',
          {
            event: 'DELETE',
            schema: 'public',
            table: 'notifications',
            filter: `user_id=eq.${user.id}`,
          },
          (payload) => {
            if (!payload.old?.id) return;
            setNotifications((prev) => prev.filter((n) => n.id !== payload.old.id));
          }
        )
        .subscribe();

      channelRef.current = channel;
    };

    setupSubscription();

    return () => {
      cancelled = true;
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
    };
  }, []); // no deps — supabase is module-scoped and stable

  /* ─── Delete a notification ─────────────────────────────────────────── */
  const handleDeleteNotification = useCallback(async (notificationId) => {
    // Find notification to check if it was unread
    const targetNotif = notifications.find((n) => n.id === notificationId);
    const wasUnread = targetNotif && !targetNotif.is_read;

    // Optimistic UI state update
    setNotifications((prev) => prev.filter((n) => n.id !== notificationId));
    if (wasUnread) {
      setUnreadCount((prev) => Math.max(0, prev - 1));
    }

    try {
      const response = await fetch('/api/notifications/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: notificationId }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'Failed to delete notification');
      }

      // Also call client supabase as fallback/realtime trigger
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        await supabase
          .from('notifications')
          .delete()
          .eq('id', notificationId)
          .eq('user_id', user.id);
      }
    } catch (err) {
      console.error('Error deleting notification:', err);
      setError('Failed to delete notification. Please try again.');
      // Revert optimistic update
      if (targetNotif) {
        setNotifications((prev) => [targetNotif, ...prev]);
        if (wasUnread) {
          setUnreadCount((prev) => prev + 1);
        }
      }
    }
  }, [notifications]);

  /* ─── Mark one notification as read ─────────────────────────────────── */
  const markAsRead = useCallback(async (notificationId) => {
    const readAtIso = new Date().toISOString();
    // Optimistic state update for instant UI feedback
    setNotifications((prev) =>
      prev.map((n) => (n.id === notificationId ? { ...n, is_read: true, read_at: n.read_at || readAtIso } : n))
    );
    setUnreadCount((prev) => Math.max(0, prev - 1));

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { error } = await supabase
        .from('notifications')
        .update({ is_read: true, read_at: readAtIso })
        .eq('id', notificationId)
        .eq('user_id', user.id);

      if (error) {
        console.error('Failed to mark notification as read in database:', error);
      }
    } catch (err) {
      console.error('Error updating notification read status:', err);
    }
  }, []);

  /* ─── Mark all notifications as read ────────────────────────────────── */
  const markAllAsRead = async () => {
    setLoading(true);
    setError(null);
    const readAtIso = new Date().toISOString();

    // Optimistic update
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true, read_at: n.read_at || readAtIso })));
    setUnreadCount(0);

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      setLoading(false);
      return;
    }

    const { error } = await supabase
      .from('notifications')
      .update({ is_read: true, read_at: readAtIso })
      .eq('user_id', user.id)
      .eq('is_read', false);

    if (error) {
      setError('Failed to mark all as read. Please try again.');
    }
    setLoading(false);
  };

  /* ─── Navigate on click ──────────────────────────────────────────────── */
  const handleNotificationClick = useCallback((notification) => {
    if (!notification.is_read) {
      markAsRead(notification.id);
    }

    const targetUrl = getNotificationUrl(notification);
    if (targetUrl) {
      router.push(targetUrl);
    }
  }, [markAsRead, router]);

  /* ─── Load more (pagination) ─────────────────────────────────────────── */
  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setError(null);

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setLoadingMore(false); return; }

    const { data, error } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .range(notifications.length, notifications.length + PAGE_SIZE - 1);

    if (error) {
      setError('Failed to load more notifications.');
    } else {
      setNotifications((prev) => [...prev, ...(data || [])]);
      setHasMore((data || []).length >= PAGE_SIZE);
    }
    setLoadingMore(false);
  };

  const markAllReadButton = unreadCount > 0 ? (
    <button
      onClick={(e) => {
        e.stopPropagation();
        markAllAsRead();
      }}
      disabled={loading}
      aria-label="Mark all notifications as read"
      className="flex items-center gap-1 text-xs font-bold text-primary hover:underline transition-all disabled:opacity-50"
    >
      {loading && (
        <DynamicLucideIcon
          name="progress_activity"
          size={12}
          className="animate-spin"
        />
      )}
      Mark all read
    </button>
  ) : null;

  if (initialNotifications === undefined && (isBootstrapping || userId === null)) {
    return (
      <div className="bg-white dark:bg-[#242428] font-display min-h-[calc(100dvh-130px)] lg:min-h-[calc(100dvh-112px)]">
        <DashboardShellSkeleton rows={5} />
      </div>
    );
  }

  return (
    <div className={`bg-white dark:bg-[#242428] font-display text-gray-900 dark:text-gray-100 flex flex-col antialiased ${!isSearching && filteredNotifications.length === 0 ? 'h-[calc(100dvh-130px)] lg:h-[calc(100dvh-112px)] overflow-hidden overscroll-none' : 'min-h-[calc(100dvh-130px)] lg:min-h-[calc(100dvh-112px)]'}`}>

      {/* ── aria-live region for real-time announcements (screen readers) ── */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {newArrivals > 0 && `${newArrivals} new notification${newArrivals > 1 ? 's' : ''} arrived`}
      </div>

      {/* ── Sticky Header with Home SearchBar ───────────────────────────── */}
      {markAllReadButton && (
        <div className="flex lg:hidden items-center justify-end px-4 py-2 border-b border-gray-100/50 dark:border-gray-800/30">
          {markAllReadButton}
        </div>
      )}
      <header className="hidden lg:block sticky top-16 z-40 bg-white/95 dark:bg-[#242428]/95 backdrop-blur-md px-4 py-3 border-b border-gray-100/50 dark:border-gray-800/30">
        <SearchBar
          placeholder="Search notifications"
          showFilter={true}
          hideFilter={true}
          value={searchQuery}
          onChange={setSearchQuery}
          isSearching={isSearching}
          leftContent={
            <div className="flex items-center justify-end w-full pr-2">
              {markAllReadButton}
            </div>
          }
        />
      </header>

      {/* ── Error Banner ─────────────────────────────────────────────────── */}
      {error && (
        <div
          role="alert"
          className="mx-auto max-w-lg w-full px-4 mb-2 mt-3"
        >
          <div className="flex items-center gap-2 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 px-4 py-3 text-sm text-red-700 dark:text-red-400">
            <DynamicLucideIcon name="error" size={16} className="shrink-0" />
            <span>{error}</span>
            <button
              onClick={() => setError(null)}
              aria-label="Dismiss error"
              className="ml-auto text-red-500 hover:text-red-700 transition-colors"
            >
              <DynamicLucideIcon name="close" size={16} />
            </button>
          </div>
        </div>
      )}

      {/* ── Main Content ─────────────────────────────────────────────────── */}
      <main
        className={`flex-1 flex flex-col w-full max-w-3xl lg:max-w-4xl mx-auto px-4 sm:px-6 pt-4 ${filteredNotifications.length > 0 ? 'pb-32' : 'pb-4'}`}
        aria-label="Notifications list"
      >
        {/* Active search filter feedback */}
        {debouncedQuery.trim() && !isSearching && (
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 px-1 mb-3">
            <span>
              Found <strong className="text-slate-800 dark:text-slate-200">{filteredNotifications.length}</strong> {filteredNotifications.length === 1 ? 'notification' : 'notifications'}
            </span>
            <button
              onClick={() => {
                setSearchQuery('');
                setDebouncedQuery('');
              }}
              className="text-primary font-bold hover:underline"
            >
              Clear
            </button>
          </div>
        )}

        {isSearching ? (
          <div className="flex flex-col items-center justify-center flex-1 py-28 min-h-[300px]" role="status" aria-label="Searching notifications">
            <div className="size-10 border-3 border-primary border-t-transparent rounded-full animate-spin" />
            <span className="sr-only">Searching notifications</span>
          </div>
        ) : filteredNotifications.length === 0 ? (
          debouncedQuery.trim() ? (
            /* ── Empty search state ─────────────────────────────────────────── */
            <div
              className="flex-1 flex flex-col items-center justify-center py-4 text-gray-400 dark:text-gray-500 text-center"
              aria-label="No matching notifications"
            >
              <EmptyStateIllustration name="search" size="md" className="mb-4" />
              <p className="font-bold text-lg text-slate-900 dark:text-white mb-1">No matching notifications</p>
              <p className="text-sm mb-6 text-slate-500 dark:text-slate-400">
                No notifications match &quot;{debouncedQuery}&quot;
              </p>
              <button
                onClick={() => {
                  setSearchQuery('');
                  setDebouncedQuery('');
                }}
                className="h-11 flex items-center justify-center px-6 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-sm hover:bg-slate-200 dark:hover:bg-slate-700 transition-all active:scale-[0.98]"
              >
                Clear Search
              </button>
            </div>
          ) : (
            /* ── Empty state ─────────────────────────────────────────────── */
            <div
              className="flex-1 flex flex-col items-center justify-center text-center py-4 text-gray-400 dark:text-gray-500"
              aria-label="No notifications"
            >
              <EmptyStateIllustration name="notifications" size="lg" className="mb-4" priority />
              <p className="font-semibold text-base text-slate-900 dark:text-white">{"You're all caught up!"}</p>
              <p className="text-sm mt-1 text-gray-400">No notifications yet.</p>
            </div>
          )
        ) : (
          <div className="space-y-0" role="list" aria-label="Notification items">
            {filteredNotifications.map((notification) => (
              <SwipeableNotificationItem
                key={notification.id}
                notification={notification}
                getIconForType={getIconForType}
                getTimeAgo={getTimeAgo}
                onClick={handleNotificationClick}
                onDelete={handleDeleteNotification}
                isOpen={openItemId === notification.id}
                onOpenChange={setOpenItemId}
              />
            ))}
          </div>
        )}

        {/* ── Load More button ─────────────────────────────────────────── */}
        {!debouncedQuery.trim() && hasMore && notifications.length > 0 && (
          <div className="mt-6 flex justify-center">
            <button
              onClick={loadMore}
              disabled={loadingMore}
              className="flex items-center gap-2 px-6 py-2.5 rounded-full border border-gray-200 dark:border-gray-700 text-sm font-semibold text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-[#2A3036] transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loadingMore ? (
                <>
                  <DynamicLucideIcon name="progress_activity" size={16} className="animate-spin" />
                  Loading…
                </>
              ) : (
                'Load more'
              )}
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
