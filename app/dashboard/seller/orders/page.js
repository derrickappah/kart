'use client';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import EmptyStateIllustration from '@/components/EmptyStateIllustration';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { formatPrice } from '@/utils/formatters';
import DashboardShellSkeleton from '@/components/dashboard/DashboardShellSkeleton';
import DesktopDashboardShell from '@/components/dashboard/DesktopDashboardShell';
import { syncSessionUserId, useSessionUserId } from '@/app/hooks/useSessionUserId';
import { readUserIdFromAuthCookies } from '@/utils/supabase/authCookie';
import { usePersistedSWR } from '@/lib/clientCache';
import { fetchSellerOrdersBundle } from '@/lib/accountBundles';

export default function SellerOrdersPage() {
  const router = useRouter();
  const userId = useSessionUserId();
  const { data: orders = [], isBootstrapping, error } = usePersistedSWR(
    'seller-orders-bundle',
    userId,
    fetchSellerOrdersBundle,
    { requireAuth: true }
  );

  useEffect(() => {
    if (userId === null) {
      const cookieUid = readUserIdFromAuthCookies();
      if (cookieUid) {
        syncSessionUserId(cookieUid);
        return;
      }
      router.push('/login');
    }
  }, [userId, router]);

  const loading = isBootstrapping || userId === undefined || userId === null;

  const statusColors = {
    Pending: 'bg-amber-500/10 text-amber-500 border-amber-500/20',
    Paid: 'bg-blue-500/10 text-blue-500 border-blue-500/20',
    Shipped: 'bg-indigo-500/10 text-indigo-500 border-indigo-500/20',
    Delivered: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
    Completed: 'bg-teal-500/10 text-teal-500 border-teal-500/20',
    Cancelled: 'bg-red-500/10 text-red-500 border-red-500/20',
  };

  const escrowColors = {
    Held: 'text-amber-500',
    Released: 'text-emerald-500',
    Refunded: 'text-red-500',
  };

  return (
    <DesktopDashboardShell>
      <div className={`bg-white dark:bg-[#242428] flex flex-col font-display antialiased ${!loading && orders.length === 0 ? 'h-[calc(100dvh-130px)] overflow-hidden overscroll-none md:h-full' : 'min-h-[calc(100dvh-130px)] md:min-h-full md:h-full'}`}>
        <div className="max-w-2xl md:max-w-none w-full mx-auto flex-1 flex flex-col bg-white dark:bg-[#242428] md:border md:border-gray-100 dark:md:border-gray-800 md:rounded-3xl overflow-hidden">
          {/* Header */}
          <header className="px-4 sm:px-6 pt-6 md:pt-6 pb-5 flex items-center justify-between sticky top-0 bg-white/90 dark:bg-[#242428]/90 backdrop-blur-md z-10 border-b border-gray-100 dark:border-gray-800">
            <div>
              <h1 className="text-2xl font-black text-slate-900 dark:text-white uppercase tracking-tight">My Sales</h1>
              <p className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest mt-1">Track your orders</p>
            </div>
            <Link href="/dashboard/seller" className="size-10 rounded-xl bg-white dark:bg-white/5 shadow-soft border border-transparent dark:border-white/5 flex items-center justify-center text-slate-400 hover:text-primary transition-colors">
              <DynamicLucideIcon name="grid_view" className="text-xl" />
            </Link>
          </header>

          <main className={`flex-1 flex flex-col px-4 sm:px-6 space-y-6 ${orders.length > 0 ? 'py-6 pb-24 md:pb-8' : 'py-4 pb-4'}`}>
            {error && (
              <div className="bg-red-500/10 border border-red-500/20 px-4 py-3 rounded-2xl text-red-500 text-[10px] font-black uppercase tracking-widest text-center">
                Error loading orders: {error.message || String(error)}
              </div>
            )}

            {loading ? (
              <DashboardShellSkeleton rows={4} />
            ) : orders.length === 0 ? (
              <div className="flex-1 flex items-center justify-center">
                <div className="w-full max-w-md bg-white dark:bg-[#1e292b] p-6 sm:p-10 rounded-3xl shadow-soft border border-transparent dark:border-white/5 flex flex-col items-center text-center space-y-5 sm:space-y-6">
                  <EmptyStateIllustration name="orders" size="md" className="mb-2" priority />
                  <div className="space-y-2">
                    <p className="text-sm font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest">No orders yet</p>
                    <p className="text-[11px] text-slate-400 leading-relaxed font-medium">Your sales will appear here once someone buys your items.</p>
                  </div>
                  <Link href="/dashboard/seller/create" className="h-12 w-full flex items-center justify-center bg-primary hover:bg-primary-dark text-white rounded-xl font-black text-xs uppercase tracking-widest transition-all active:scale-[0.98] shadow-lg shadow-primary/20">
                    Create a Listing
                  </Link>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-1 xl:grid-cols-2 gap-4">
              {orders.map((order) => (
                <Link
                  key={order.id}
                  href={`/dashboard/orders/${order.id}`}
                  className="bg-white dark:bg-[#1e292b] p-4 rounded-3xl shadow-soft border border-transparent dark:border-white/5 flex items-center gap-4 hover:shadow-md transition-all active:scale-[0.98] group"
                >
                  <div className="size-20 rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-800 relative shrink-0">
                    <Image
                      src={order.product?.images?.[0] || order.product?.image_url || '/placeholder.png'}
                      alt={order.product?.title || 'Product'}
                      fill
                      className="object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                  </div>
                  
                  <div className="flex-1 min-w-0 space-y-1">
                    <h3 className="text-sm font-black text-slate-900 dark:text-white truncate uppercase tracking-tight">
                      {order.product?.title || 'Unknown Product'}
                    </h3>
                    <p className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest truncate">
                      Buyer: {order.buyer?.display_name || order.buyer?.email?.split('@')[0] || 'Unknown'}
                    </p>
                    <div className="flex items-center gap-2">
                        <span className={`text-[9px] font-black px-2 py-1 rounded-lg border uppercase tracking-widest ${statusColors[order.status] || 'bg-slate-500/10 text-slate-500 border-slate-500/20'}`}>
                            {order.status}
                        </span>
                    </div>
                  </div>

                  <div className="text-right space-y-1">
                    <p className="text-sm font-black text-primary uppercase tracking-tight">
                        ₵{formatPrice(order.seller_payout_amount || order.total_amount)}
                    </p>
                    {order.escrow_status && (
                        <p className={`text-[8px] font-bold uppercase tracking-widest ${escrowColors[order.escrow_status] || 'text-slate-400'}`}>
                            Escrow: {order.escrow_status}
                        </p>
                    )}
                  </div>
                </Link>
              ))}
              </div>
            )}
          </main>
        </div>
      </div>
    </DesktopDashboardShell>
  );
}
