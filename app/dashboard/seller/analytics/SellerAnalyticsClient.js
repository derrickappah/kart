'use client';

import { useState } from 'react';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import DesktopDashboardShell from '@/components/dashboard/DesktopDashboardShell';
import DashboardShellSkeleton from '@/components/dashboard/DashboardShellSkeleton';
import { useSessionUserId } from '@/app/hooks/useSessionUserId';
import { usePersistedSWR } from '@/lib/clientCache';
import { fetchSellerAnalyticsBundle } from '@/lib/accountBundles';

const SellerAreaChart = dynamic(
    () => import('@/components/dashboard/SellerAreaChart'),
    {
        ssr: false,
        loading: () => <div className="h-full w-full rounded-2xl bg-slate-100 dark:bg-slate-800/40 animate-pulse" />,
    }
);

export default function SellerAnalyticsClient(props) {
    const hasInitialProps = props.orders !== undefined || props.productStats !== undefined;
    const userId = useSessionUserId();
    const { data: fetchedBundle, isBootstrapping } = usePersistedSWR(
        'seller-analytics-bundle',
        hasInitialProps ? null : userId,
        fetchSellerAnalyticsBundle,
        { requireAuth: !hasInitialProps }
    );

    const active = hasInitialProps ? props : (fetchedBundle || {});
    const {
        orders = [],
        totalViews = 0,
        totalShares = 0,
        totalLikes = 0,
        productStats = []
    } = active;

    const [period, setPeriod] = useState(30);

    // Calculate dates & filter orders by period
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - (period - 1));
    cutoffDate.setHours(0, 0, 0, 0);

    const filteredOrders = orders.filter(order => {
        const orderDate = new Date(order.created_at);
        return orderDate >= cutoffDate;
    });

    const totalSales = filteredOrders.length;
    const totalRevenue = filteredOrders.reduce((sum, order) => 
        sum + parseFloat(order.seller_payout_amount || order.total_amount || 0)
    , 0);

    // Compute chart data dynamically
    const chartData = [];
    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    for (let i = period - 1; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        d.setHours(0, 0, 0, 0);

        let label = '';
        if (period === 7) {
            label = weekdays[d.getDay()];
        } else {
            label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        }

        const dayTotal = filteredOrders.filter(order => {
            const orderDate = new Date(order.created_at);
            return orderDate.toDateString() === d.toDateString();
        }).reduce((sum, order) => 
            sum + parseFloat(order.seller_payout_amount || order.total_amount || 0)
        , 0);

        chartData.push({
            label,
            val: dayTotal
        });
    }

    if (!hasInitialProps && (isBootstrapping || userId === null)) {
        return (
            <DesktopDashboardShell>
                <div className="bg-white dark:bg-[#242428] font-display antialiased min-h-screen md:min-h-0">
                    <div className="relative flex w-full flex-col max-w-2xl md:max-w-none mx-auto">
                        <DashboardShellSkeleton rows={5} />
                    </div>
                </div>
            </DesktopDashboardShell>
        );
    }

    return (
        <DesktopDashboardShell>
            <div className="bg-white dark:bg-[#242428] font-display antialiased min-h-screen md:min-h-0 transition-colors duration-200">
                <div className="relative flex h-full min-h-screen md:min-h-0 w-full flex-col max-w-2xl md:max-w-none mx-auto bg-white dark:bg-[#242428] md:border md:border-gray-100 dark:md:border-gray-800 md:rounded-3xl overflow-hidden">
                
                    {/* Main Content */}
                    <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 md:py-8 space-y-6 pb-28 md:pb-8 overflow-y-auto no-scrollbar">
                        {/* Header Section */}
                        <div className="flex items-center justify-between mb-2">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 ml-2">Analytics</h3>
                            <button 
                                onClick={() => setPeriod(period === 30 ? 7 : 30)}
                                className="flex items-center gap-1.5 bg-white dark:bg-[#1e292b] border border-[#dce3e5] dark:border-white/5 rounded-xl px-3 py-1.5 shadow-soft active:scale-95 transition-all text-[11px] font-bold text-slate-600 dark:text-slate-300"
                            >
                                <DynamicLucideIcon name="calendar_today" className="text-primary text-[16px]" />
                                Last {period} Days
                            </button>
                        </div>

                        {/* Metrics Grid */}
                        <section className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                            {/* Total Revenue */}
                            <div className="col-span-2 sm:col-span-1 bg-white dark:bg-[#1e292b] p-6 rounded-2xl shadow-soft border border-transparent dark:border-white/5 relative overflow-hidden group">
                            <div className="absolute right-0 top-0 w-32 h-32 bg-primary/5 rounded-bl-full -mr-8 -mt-8 transition-transform group-hover:scale-110 duration-500"></div>
                            <div className="flex justify-between items-start mb-3 relative z-10">
                                <div className="flex items-center gap-2.5 text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                                    <div className="p-2 bg-primary/10 rounded-xl">
                                        <DynamicLucideIcon name="payments" className="text-primary text-[20px] fill-1" />
                                    </div>
                                    Total Revenue
                                </div>
                            </div>
                            <p className="text-3xl font-black tracking-tight text-slate-900 dark:text-white relative z-10">₵{totalRevenue.toFixed(2)}</p>
                        </div>

                        {/* Items Sold */}
                        <div className="bg-white dark:bg-[#1e292b] p-5 rounded-2xl shadow-soft border border-transparent dark:border-white/5 flex flex-col justify-between">
                            <div>
                                <p className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Items Sold</p>
                                <div className="flex items-baseline gap-1">
                                    <p className="text-2xl font-black text-slate-900 dark:text-white">{totalSales}</p>
                                </div>
                            </div>
                        </div>

                        {/* Total Views */}
                        <div className="bg-white dark:bg-[#1e292b] p-5 rounded-2xl shadow-soft border border-transparent dark:border-white/5 flex flex-col justify-between">
                            <div>
                                <p className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Total Views</p>
                                <p className="text-2xl font-black text-slate-900 dark:text-white">
                                    {totalViews >= 1000 ? `${(totalViews / 1000).toFixed(1)}k` : totalViews}
                                </p>
                            </div>
                            <div className="flex items-center gap-1 mt-4 text-[10px] font-bold text-primary">
                                <DynamicLucideIcon name="visibility" className="text-[14px]" />
                                Live tracking
                            </div>
                        </div>
                    </section>

                    {/* Earnings Chart */}
                    <section className="bg-white dark:bg-[#1e292b] rounded-2xl p-6 shadow-soft border border-transparent dark:border-white/5">
                        <div className="flex justify-between items-end mb-6">
                            <div>
                                <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">Earnings Overview</h3>
                                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Past 7 days performance</p>
                            </div>
                        </div>

                        {/* Chart Container */}
                        <div className="w-full h-44 relative">
                            {chartData.length > 0 ? (
                                <SellerAreaChart data={chartData} showGrid={true} decimalPlaces={2} />
                            ) : (
                                <div className="w-full h-full flex items-center justify-center text-slate-300 dark:text-slate-700">
                                    <span className="text-xs font-bold uppercase tracking-widest">No data available</span>
                                </div>
                            )}
                        </div>
                    </section>

                    {/* Top Listings Section */}
                    <section className="space-y-4">
                        <div className="flex justify-between items-center px-1">
                            <h3 className="text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider">Top Listings</h3>
                            <button className="text-[11px] font-bold text-primary hover:text-primary-dark transition-colors uppercase tracking-widest">View All</button>
                        </div>
                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                            {productStats.map((item) => (
                                <div key={item.id} className="bg-white dark:bg-[#1e292b] p-3 pr-4 rounded-xl shadow-soft border border-transparent dark:border-white/5 flex items-center gap-4 hover:shadow-md transition-all active:scale-[0.99] cursor-pointer">
                                    <div className="h-16 w-16 shrink-0 rounded-xl bg-slate-100 dark:bg-slate-800 overflow-hidden relative">
                                        <img className="h-full w-full object-cover" src={item.image_url} alt={item.title} />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <h4 className="text-[13px] font-bold text-slate-900 dark:text-white truncate mb-1.5">{item.title}</h4>
                                        <div className="flex items-center gap-4">
                                            <div className="flex items-center gap-1 text-[10px] font-bold text-slate-400 uppercase tracking-tight">
                                                <DynamicLucideIcon name="visibility" className="text-[16px] text-slate-300 dark:text-slate-600" />
                                                {item.views}
                                            </div>
                                            <div className="flex items-center gap-1 text-[10px] font-bold text-slate-400 uppercase tracking-tight">
                                                <DynamicLucideIcon name="favorite" className="text-[16px] text-primary/70" />
                                                {item.favorites}
                                            </div>
                                            <div className="flex items-center gap-1 text-[10px] font-bold text-slate-400 uppercase tracking-tight">
                                                <DynamicLucideIcon name="share" className="text-[16px] text-blue-400" />
                                                {item.shares || 0}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="flex flex-col items-end gap-1">
                                        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">Conv. Rate</span>
                                        <span className={`text-[10px] font-black px-2 py-1 rounded-lg ${parseFloat(item.conversionRate) > 5 ? 'bg-primary/10 text-primary' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'}`}>
                                            {item.conversionRate}%
                                        </span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </section>
                    </main>
                </div>
            </div>
        </DesktopDashboardShell>
    );
}
