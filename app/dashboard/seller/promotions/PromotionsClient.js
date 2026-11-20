'use client';

import Link from 'next/link';
import Image from 'next/image';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import EmptyStateIllustration from '@/components/EmptyStateIllustration';
import DesktopDashboardShell from '@/components/dashboard/DesktopDashboardShell';
import DashboardShellSkeleton from '@/components/dashboard/DashboardShellSkeleton';
import { useSessionUserId } from '@/app/hooks/useSessionUserId';
import { usePersistedSWR } from '@/lib/clientCache';
import { fetchSellerPromotionsBundle } from '@/lib/accountBundles';

export default function PromotionsClient() {
    const userId = useSessionUserId();
    const { data: ads = [], isBootstrapping } = usePersistedSWR(
        'seller-promotions-bundle',
        userId,
        fetchSellerPromotionsBundle,
        { requireAuth: true }
    );

    if (isBootstrapping || userId === null) {
        return (
            <DesktopDashboardShell>
                <div className="bg-white dark:bg-[#242428] font-display antialiased min-h-screen md:min-h-0">
                    <div className="relative flex w-full flex-col max-w-2xl md:max-w-none mx-auto">
                        <DashboardShellSkeleton rows={4} />
                    </div>
                </div>
            </DesktopDashboardShell>
        );
    }

    const activeAds = ads.filter(ad => ad.status === 'Active');
    const totalSpent = ads.reduce((sum, ad) => sum + parseFloat(ad.cost || 0), 0);
    const totalViews = ads.reduce((sum, ad) => sum + (ad.views || 0), 0);
    const totalClicks = ads.reduce((sum, ad) => sum + (ad.clicks || 0), 0);

    return (
        <DesktopDashboardShell>
            <div className={`bg-white dark:bg-[#242428] font-display antialiased transition-colors duration-200 flex flex-col ${ads.length === 0 ? 'h-[calc(100dvh-130px)] md:h-full overflow-hidden overscroll-none' : 'min-h-[calc(100dvh-130px)] md:min-h-full md:h-full'}`}>
                <div className="relative flex flex-1 w-full flex-col max-w-2xl md:max-w-none mx-auto bg-white dark:bg-[#242428] md:border md:border-gray-100 dark:md:border-gray-800 md:rounded-3xl overflow-hidden">

                    <main className={`flex-1 flex flex-col px-4 sm:px-6 lg:px-8 ${ads.length > 0 ? 'py-6 md:py-8 space-y-6 pb-28 md:pb-8 overflow-y-auto no-scrollbar' : 'py-4 space-y-4'}`}>
                        <div className="space-y-1">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 ml-1">Promotions</h3>
                        </div>

                        {/* Activity Overview */}
                        <section className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-2 xl:grid-cols-4 gap-3">
                        <div className="bg-white dark:bg-[#1e292b] p-4 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800/80">
                            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1 block">Active Promos</span>
                            <p className="text-2xl font-black text-slate-900 dark:text-white">{activeAds.length}</p>
                        </div>
                        <div className="bg-white dark:bg-[#1e292b] p-4 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800/80">
                            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1 block">Total Spent</span>
                            <p className="text-2xl font-black text-primary">₵{totalSpent.toFixed(2)}</p>
                        </div>
                        <div className="bg-white dark:bg-[#1e292b] p-4 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800/80">
                            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1 block">Total Views</span>
                            <div className="flex items-center gap-2">
                                <span className="text-2xl font-black text-slate-900 dark:text-white">{totalViews}</span>
                                <DynamicLucideIcon name="visibility" className="text-primary text-sm font-bold" />
                            </div>
                        </div>
                        <div className="bg-white dark:bg-[#1e292b] p-4 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800/80">
                            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1 block">Total Clicks</span>
                            <div className="flex items-center gap-2">
                                <span className="text-2xl font-black text-slate-900 dark:text-white">{totalClicks}</span>
                                <DynamicLucideIcon name="touch_app" className="text-primary text-sm font-bold" />
                            </div>
                        </div>
                    </section>

                    {/* Promotions List */}
                    <div className={`flex-1 flex flex-col ${ads.length > 0 ? 'space-y-3.5' : 'space-y-3'}`}>
                        <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider ml-1">Current & Past Promos</h3>

                        {ads.length > 0 ? (
                            ads.map(ad => (
                                <div key={ad.id} className="bg-white dark:bg-[#1e292b] rounded-2xl overflow-hidden shadow-sm border border-slate-200 dark:border-slate-800/80 flex flex-col group active:scale-[0.99] transition-all">
                                    <Link href={`/dashboard/seller/promotions/${ad.id}`} className="p-4 flex items-center gap-3.5">
                                        <div className="size-16 rounded-xl bg-slate-100 dark:bg-slate-800 shrink-0 overflow-hidden relative border border-slate-200 dark:border-slate-800">
                                            {ad.product?.image_url ? (
                                                <Image src={ad.product.image_url} alt={ad.product.title} fill className="object-cover" />
                                            ) : (
                                                <div className="w-full h-full flex items-center justify-center text-slate-300 dark:text-slate-600">
                                                    <DynamicLucideIcon name="image" className="text-2xl" />
                                                </div>
                                            )}
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-1.5 mb-1">
                                                <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                                                    ad.ad_type === 'Featured'
                                                        ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'
                                                        : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                                                }`}>
                                                    {ad.ad_type}
                                                </span>
                                                <div className={`size-1.5 rounded-full ${ad.status === 'Active' ? 'bg-emerald-500' : 'bg-slate-400'}`}></div>
                                                <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase">{ad.status}</span>
                                            </div>
                                            <h4 className="font-bold text-slate-900 dark:text-white truncate text-sm mb-0.5">{ad.product?.title || 'Unknown Item'}</h4>
                                            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                                Ends {new Date(ad.end_date).toLocaleDateString()}
                                            </p>
                                        </div>
                                        <div className="size-8 rounded-lg bg-slate-50 dark:bg-white/5 flex items-center justify-center text-slate-400 group-hover:text-primary transition-colors">
                                            <DynamicLucideIcon name="chevron_right" className="text-lg" />
                                        </div>
                                    </Link>

                                    {/* Stats Bar */}
                                    <div className="bg-slate-50/60 dark:bg-white/[0.02] grid grid-cols-3 divide-x divide-slate-100 dark:divide-slate-800/80 border-t border-slate-100 dark:border-slate-800/80">
                                        <div className="py-2.5 flex flex-col items-center justify-center gap-0.5">
                                            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-tight">Views</span>
                                            <span className="text-sm font-black text-slate-900 dark:text-white">{ad.views || 0}</span>
                                        </div>
                                        <div className="py-2.5 flex flex-col items-center justify-center gap-0.5">
                                            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-tight">Clicks</span>
                                            <span className="text-sm font-black text-slate-900 dark:text-white">{ad.clicks || 0}</span>
                                        </div>
                                        <div className="py-2.5 flex flex-col items-center justify-center gap-0.5">
                                            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-tight">Cost</span>
                                            <span className="text-xs font-black text-primary uppercase leading-none">₵{parseFloat(ad.cost || 0).toFixed(2)}</span>
                                        </div>
                                    </div>

                                    <Link href={`/marketplace/${ad.product_id}`} className="py-2.5 text-center text-[11px] font-bold text-slate-500 dark:text-slate-400 hover:text-primary transition-colors border-t border-slate-100 dark:border-slate-800/80 uppercase tracking-wider hover:bg-slate-50 dark:hover:bg-white/5">
                                        View Live Item
                                    </Link>
                                </div>
                            ))
                        ) : (
                            <div className="flex-1 flex flex-col items-center justify-center text-center p-4 sm:p-6 bg-white dark:bg-[#1e292b] rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-800 shadow-sm">
                                <EmptyStateIllustration name="promotions" size="md" className="mb-3" priority />
                                <p className="text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider">No promotions yet</p>
                                <Link href="/dashboard/seller/listings" className="text-primary text-xs font-bold uppercase tracking-wider mt-2 inline-block hover:underline">Pick an item to boost</Link>
                            </div>
                        )}
                    </div>

                    </main>
                </div>
            </div>
        </DesktopDashboardShell>
    );
}
