'use client';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import EmptyStateIllustration from '@/components/EmptyStateIllustration';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import SearchBar from '@/components/SearchBar';
import { formatPrice } from '@/utils/formatters';
import DesktopDashboardShell from '@/components/dashboard/DesktopDashboardShell';
import DashboardShellSkeleton from '@/components/dashboard/DashboardShellSkeleton';
import { useSessionUserId } from '@/app/hooks/useSessionUserId';
import { usePersistedSWR } from '@/lib/clientCache';
import { fetchOrdersBundle } from '@/lib/accountBundles';

const STATUS_CONFIG = {
  'pending':   { label: 'Pending',   color: '#F59E0B', bg: 'bg-amber-500/10',   text: 'text-amber-600 dark:text-amber-400',   border: 'border-amber-500/20'  },
  'paid':      { label: 'Paid',      color: '#10B981', bg: 'bg-emerald-500/10', text: 'text-emerald-600 dark:text-emerald-400', border: 'border-emerald-500/20' },
  'shipped':   { label: 'Shipped',   color: '#3B82F6', bg: 'bg-blue-500/10',    text: 'text-blue-600 dark:text-blue-400',      border: 'border-blue-500/20'   },
  'delivered': { label: 'Delivered', color: '#8B5CF6', bg: 'bg-violet-500/10',  text: 'text-violet-600 dark:text-violet-400',  border: 'border-violet-500/20' },
  'completed': { label: 'Completed', color: '#10B981', bg: 'bg-emerald-500/10', text: 'text-emerald-600 dark:text-emerald-400', border: 'border-emerald-500/20' },
  'cancelled': { label: 'Cancelled', color: '#EF4444', bg: 'bg-red-500/10',     text: 'text-red-600 dark:text-red-400',        border: 'border-red-500/20'    },
  'refunded':  { label: 'Refunded',  color: '#EF4444', bg: 'bg-red-500/10',     text: 'text-red-600 dark:text-red-400',        border: 'border-red-500/20'    },
};

const FILTERS = ['All', 'Active', 'Completed', 'Cancelled'];

export default function OrdersClient({ orders: initialOrders }) {
  const userId = useSessionUserId();
  const { data: fetchedOrders, isBootstrapping } = usePersistedSWR(
    'orders-bundle',
    initialOrders !== undefined ? null : userId,
    fetchOrdersBundle,
    { requireAuth: initialOrders === undefined }
  );
  const orders = initialOrders !== undefined ? initialOrders : (fetchedOrders || []);
  const [activeFilter, setActiveFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);

  useEffect(() => {
    const handleOrdersSearch = (e) => {
      const q = e.detail?.query ?? '';
      setSearchQuery(q);
    };
    window.addEventListener('kart:orders-search', handleOrdersSearch);
    return () => window.removeEventListener('kart:orders-search', handleOrdersSearch);
  }, []);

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

  const filteredOrders = orders.filter((order) => {
    const s = order.status?.toLowerCase();
    let matchesFilter = true;
    if (activeFilter === 'Active') matchesFilter = ['pending', 'paid', 'shipped', 'delivered'].includes(s);
    else if (activeFilter === 'Completed') matchesFilter = s === 'completed';
    else if (activeFilter === 'Cancelled') matchesFilter = s === 'cancelled' || s === 'refunded';

    if (!matchesFilter) return false;

    if (debouncedQuery.trim()) {
      const query = debouncedQuery.toLowerCase().trim();
      const titleMatch = order.product?.title?.toLowerCase().includes(query);
      const sellerMatch = (order.seller?.display_name || order.seller?.email)?.toLowerCase().includes(query);
      const statusMatch = order.status?.toLowerCase().includes(query);
      const amountMatch = order.total_amount?.toString().includes(query);
      const idMatch = order.id?.toLowerCase().includes(query);
      return titleMatch || sellerMatch || statusMatch || amountMatch || idMatch;
    }

    return true;
  });

  if (initialOrders === undefined && (isBootstrapping || userId === null)) {
    return (
      <DesktopDashboardShell>
        <DashboardShellSkeleton rows={5} />
      </DesktopDashboardShell>
    );
  }

  return (
    <DesktopDashboardShell>
      <div className={`bg-white dark:bg-[#242428] font-display antialiased flex flex-col ${!isSearching && filteredOrders.length === 0 ? 'h-[calc(100dvh-130px)] overflow-hidden overscroll-none md:h-full' : 'min-h-[calc(100dvh-130px)] md:min-h-full md:h-full'}`}>
        <div className="max-w-2xl md:max-w-none w-full mx-auto flex-1 flex flex-col bg-white dark:bg-[#242428] md:border md:border-gray-100 dark:md:border-gray-800 md:rounded-3xl shadow-sm overflow-hidden">

          {/* ── Sticky Header with Home SearchBar ── */}
          <div className="flex lg:hidden items-center gap-2 overflow-x-auto no-scrollbar px-4 py-2.5 border-b border-gray-100/50 dark:border-gray-800/30">
            {FILTERS.map((f) => (
              <button
                key={f}
                onClick={() => setActiveFilter(f)}
                className={`chip ${activeFilter === f ? 'chip-active' : 'chip-inactive'} whitespace-nowrap`}
              >
                {f}
              </button>
            ))}
          </div>
          <header className="hidden lg:block sticky top-16 z-40 px-4 lg:px-6 py-4 bg-white/95 dark:bg-[#242428]/95 backdrop-blur-md border-b border-gray-100/50 dark:border-gray-800/30">
          <SearchBar
            placeholder="Search your orders"
            showFilter={true}
            hideFilter={true}
            value={searchQuery}
            onChange={setSearchQuery}
            isSearching={isSearching}
            leftContent={
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1">
                {FILTERS.map((f) => (
                  <button
                    key={f}
                    onClick={() => setActiveFilter(f)}
                    className={`chip ${activeFilter === f ? 'chip-active' : 'chip-inactive'} whitespace-nowrap`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            }
          />
        </header>

        {/* ── Order List ── */}
        <main className={`flex-1 flex flex-col gap-3 px-4 pt-4 ${filteredOrders.length > 0 ? 'pb-32' : 'pb-4'}`}>
          {/* Active search filter feedback */}
          {debouncedQuery.trim() && !isSearching && (
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 px-1 mb-1">
              <span>
                Found <strong className="text-slate-800 dark:text-slate-200">{filteredOrders.length}</strong> {filteredOrders.length === 1 ? 'order' : 'orders'}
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
            <div className="flex flex-col items-center justify-center flex-1 py-28 min-h-[300px]" role="status" aria-label="Searching orders">
              <div className="size-10 border-3 border-primary border-t-transparent rounded-full animate-spin" />
              <span className="sr-only">Searching orders</span>
            </div>
          ) : filteredOrders.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-1 xl:grid-cols-2 gap-3 lg:gap-4">
              {filteredOrders.map((order) => {
                const productImage = order.product?.images?.[0] || order.product?.image_url;
              const sellerName = order.seller?.display_name || order.seller?.email?.split('@')[0] || 'Unknown';
              const rawStatus = order.status?.toLowerCase() || 'pending';
              const status = STATUS_CONFIG[rawStatus] || STATUS_CONFIG['pending'];
              const date = new Date(order.created_at).toLocaleDateString('en-GB', {
                day: 'numeric', month: 'short', year: 'numeric',
              });
              const isActive = ['pending', 'paid', 'shipped', 'delivered'].includes(rawStatus);

              return (
                <Link
                  key={order.id}
                  href={`/dashboard/orders/${order.id}`}
                  className="group bg-white dark:bg-[#1a2325] rounded-3xl border border-black/5 dark:border-white/5 shadow-sm hover:shadow-md hover:border-black/10 dark:hover:border-white/10 transition-all duration-200 overflow-hidden active:scale-[0.99]"
                >
                  <div className="flex gap-4 p-4">
                    {/* Product Image */}
                    <div className="size-20 shrink-0 rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-800 relative border border-black/5 dark:border-white/5">
                      {productImage ? (
                        <Image
                          src={productImage}
                          alt={order.product?.title || 'Product'}
                          fill
                          className="object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <DynamicLucideIcon name="image" className="text-slate-300 text-2xl" />
                        </div>
                      )}
                    </div>

                    {/* Info */}
                    <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                      <div>
                        <div className="flex items-start justify-between gap-2 mb-1">
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-snug line-clamp-2 flex-1">
                            {order.product?.title || 'Item'}
                          </h3>
                          {/* Status Badge */}
                          <span className={`shrink-0 text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full border ${status.bg} ${status.text} ${status.border}`}>
                            {status.label}
                          </span>
                        </div>
                        <p className="text-base font-black text-primary">
                          ₵{formatPrice(order.total_amount)}
                        </p>
                      </div>

                      <div className="flex items-center justify-between mt-2">
                        <div className="flex items-center gap-1.5">
                          <div className="size-4 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                            <DynamicLucideIcon name="person" className="text-primary text-[10px]" />
                          </div>
                          <span className="text-[11px] text-slate-400 font-medium truncate max-w-[90px]">{sellerName}</span>
                        </div>
                        <div className="flex items-center gap-1 text-[11px] text-slate-400">
                          <DynamicLucideIcon name="calendar_today" className="text-[11px]" />
                          <span>{date}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Active progress bar accent */}
                  {isActive && (
                    <div className="h-0.5 w-full" style={{ backgroundColor: status.color, opacity: 0.4 }} />
                  )}
                </Link>
              );
            })}
            </div>
          ) : debouncedQuery.trim() ? (
            /* ── Empty Search State ── */
            <div className="flex flex-col items-center justify-center flex-1 py-4 text-center">
              <EmptyStateIllustration name="search" size="md" className="mb-4" />
              <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-1">
                No matching orders
              </h2>
              <p className="text-sm text-slate-400 mb-6 text-center max-w-[240px]">
                No {activeFilter !== 'All' ? activeFilter.toLowerCase() : ''} orders match &quot;{debouncedQuery}&quot;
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
            /* ── Empty Filter State ── */
            <div className="flex flex-col items-center justify-center flex-1 py-4 text-center">
              <EmptyStateIllustration name="orders" size="lg" className="mb-5" priority />
              <h2 className="text-xl font-black text-slate-900 dark:text-white mb-2">
                {activeFilter === 'All' ? 'No orders yet' : `No ${activeFilter} orders`}
              </h2>
              <p className="text-sm text-slate-400 mb-8 max-w-[220px] leading-relaxed">
                {activeFilter === 'All'
                  ? "You haven't purchased anything yet. Explore the marketplace to get started."
                  : `You have no ${activeFilter.toLowerCase()} orders at the moment.`}
              </p>
              {activeFilter === 'All' ? (
                <Link
                  href="/marketplace"
                  className="h-12 flex items-center justify-center px-8 rounded-2xl bg-primary text-white font-bold text-sm shadow-lg shadow-primary/25 hover:bg-primary-dark transition-all active:scale-[0.98]"
                >
                  Browse Marketplace
                </Link>
              ) : (
                <button
                  onClick={() => setActiveFilter('All')}
                  className="h-12 flex items-center justify-center px-8 rounded-2xl bg-slate-100 dark:bg-white/5 text-slate-700 dark:text-white font-bold text-sm transition-all active:scale-[0.98] hover:bg-slate-200 dark:hover:bg-white/10"
                >
                  View All Orders
                </button>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
    </DesktopDashboardShell>
  );
}
