'use client';
import { useState } from 'react';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import Link from 'next/link';
import { timeAgo } from '../../utils/dateUtils';
import FollowersListModal from '@/components/FollowersListModal';
import { getAvatarUrl } from '@/utils/avatar';
import DesktopDashboardShell from '@/components/dashboard/DesktopDashboardShell';
import { useSessionUserId } from '@/app/hooks/useSessionUserId';
import { usePersistedSWR } from '@/lib/clientCache';
import { fetchProfileBundle } from '@/lib/accountBundles';

function ProfileSkeleton() {
    return (
        <div className="min-h-[calc(100dvh-130px)] w-full bg-white dark:bg-[#242428] px-4 lg:px-8 py-6">
            <div className="mx-auto w-full max-w-3xl">
                <div className="flex items-center gap-4">
                    <div className="size-20 rounded-full bg-gray-100 dark:bg-[#2f2f35] shimmer" />
                    <div className="space-y-2">
                        <div className="h-6 w-40 rounded-full bg-gray-100 dark:bg-[#2f2f35] shimmer" />
                        <div className="h-4 w-28 rounded-full bg-gray-100 dark:bg-[#2f2f35] shimmer" />
                    </div>
                </div>
                <div className="mt-6 grid grid-cols-3 gap-3">
                    {Array.from({ length: 3 }).map((_, i) => (
                        <div key={i} className="h-16 rounded-2xl bg-gray-100 dark:bg-[#2f2f35] shimmer" />
                    ))}
                </div>
                <div className="mt-6 space-y-3">
                    {Array.from({ length: 5 }).map((_, i) => (
                        <div key={i} className="h-16 rounded-xl bg-gray-100 dark:bg-[#2f2f35] shimmer" />
                    ))}
                </div>
            </div>
        </div>
    );
}

export default function ProfileClient({ initialData }) {
    const [modalConfig, setModalConfig] = useState({ isOpen: false, type: 'followers' });
    const userId = useSessionUserId();
    const { data: fetchedData, error, mutate } = usePersistedSWR(
        'profile-bundle',
        initialData ? null : userId,
        fetchProfileBundle,
        { requireAuth: !initialData }
    );

    const activeData = initialData || fetchedData;

    if (!activeData) {
        if (error && !initialData) {
            return (
                <div className="min-h-[calc(100dvh-130px)] w-full bg-white dark:bg-[#242428] flex flex-col items-center justify-center px-6 py-12 text-center">
                    <div className="size-14 rounded-full bg-rose-500/10 text-rose-500 flex items-center justify-center mb-4">
                        <DynamicLucideIcon name="sync_problem" size={28} />
                    </div>
                    <h2 className="text-lg font-bold text-[#111618] dark:text-white mb-1">
                        Could not load your profile
                    </h2>
                    <p className="text-sm text-[#5e7d87] dark:text-gray-400 max-w-xs mb-6">
                        Please check your connection and try again.
                    </p>
                    <button
                        type="button"
                        onClick={() => mutate()}
                        className="px-6 py-2.5 rounded-xl bg-[#1daddd] hover:bg-[#1796c0] text-white text-sm font-bold transition-colors shadow-sm"
                    >
                        Retry
                    </button>
                </div>
            );
        }
        return <ProfileSkeleton />;
    }

    const { user, profile, wallet, stats } = activeData;
    const displayName = profile?.display_name || user?.email?.split('@')[0] || 'User';

    return (
        <DesktopDashboardShell user={user} profile={profile}>
            <div className="bg-white dark:bg-[#242428] font-display text-[#111618] dark:text-gray-100 min-h-screen md:min-h-0 pb-4 md:pb-0 overflow-x-hidden profile-page">
                <main className="max-w-2xl md:max-w-none mx-auto flex flex-col gap-6 px-4 sm:px-6 md:px-0 pt-6 md:pt-0 pb-12 md:pb-6 bg-white dark:bg-[#242428]">
                {/* Profile Header Section - Mobile & Small Tablet (< md) */}
                <section className="flex md:hidden items-center gap-4 animate-fade-in">
                    <div className="relative shrink-0">
                        <div className="w-20 h-20 rounded-full p-0.5 border-2 border-dashed border-[#1daddd]/30">
                            <div className="w-full h-full rounded-full bg-gray-200 overflow-hidden bg-cover bg-center shadow-sm"
                                style={{ backgroundImage: `url('${getAvatarUrl(profile, user?.id)}')` }}>
                            </div>
                        </div>
                    </div>
                    <div className="flex-1 min-w-0 space-y-0.5">
                        <h1 className="text-xl font-bold leading-tight tracking-tight text-[#111618] dark:text-white truncate">{displayName}</h1>
                        <p className="text-xs text-[#5e7d87] dark:text-gray-400 font-medium">
                            Joined {timeAgo(user?.created_at)}
                        </p>
                    </div>
                    <Link href="/profile/edit" className="flex items-center justify-center size-10 rounded-full bg-[#1daddd]/10 text-[#1daddd] hover:bg-[#1daddd] hover:text-white transition-colors duration-300 shrink-0">
                        <DynamicLucideIcon name="edit" size={18} />
                    </Link>
                </section>

                {/* Profile Header Section - Tablet & Desktop */}
                <section className="hidden md:flex items-center justify-between gap-6 p-6 bg-gray-50/70 dark:bg-[#28292d] rounded-2xl border border-gray-100 dark:border-gray-800 animate-fade-in">
                    <div className="flex items-center gap-5 min-w-0">
                        <div className="relative shrink-0">
                            <div className="size-20 rounded-full p-0.5 border-2 border-dashed border-primary/40">
                                <div className="w-full h-full rounded-full bg-gray-200 overflow-hidden bg-cover bg-center shadow-sm"
                                    style={{ backgroundImage: `url('${getAvatarUrl(profile, user?.id)}')` }}>
                                </div>
                            </div>
                        </div>
                        <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex items-center gap-2.5 flex-wrap">
                                <h1 className="text-2xl font-black leading-tight tracking-tight text-gray-900 dark:text-white truncate">
                                    {displayName}
                                </h1>
                                {profile?.campus && (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-primary/10 text-primary border border-primary/20">
                                        <DynamicLucideIcon name="location_on" size={12} />
                                        {profile.campus}
                                    </span>
                                )}
                            </div>
                            <p className="text-xs text-gray-500 dark:text-gray-400 font-medium">
                                {user?.email} • Member since {timeAgo(user?.created_at)}
                            </p>
                        </div>
                    </div>
                    <Link 
                        href="/profile/edit" 
                        className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white dark:bg-[#1f2124] border border-gray-200 dark:border-gray-700 text-xs font-bold text-primary hover:bg-primary hover:text-white transition-all shadow-2xs shrink-0"
                    >
                        <DynamicLucideIcon name="edit" size={16} />
                        <span>Edit Profile</span>
                    </Link>
                </section>

                {/* Stats Section - Mobile & Small Tablet (< md) */}
                <section className="flex md:hidden items-center justify-around py-3 border-y border-gray-100 dark:border-gray-800/80">
                    <Link
                        href="/dashboard/seller/listings"
                        className="flex items-center gap-1.5 hover:opacity-80 transition-opacity"
                    >
                        <span className="text-base font-bold text-[#111618] dark:text-white">{stats.listings}</span>
                        <span className="text-sm text-[#5e7d87] dark:text-gray-400 font-medium">Listings</span>
                    </Link>
                    <span className="text-gray-300 dark:text-gray-700 select-none">•</span>
                    <button
                        type="button"
                        onClick={() => setModalConfig({ isOpen: true, type: 'followers' })}
                        className="flex items-center gap-1.5 hover:opacity-80 transition-opacity cursor-pointer"
                    >
                        <span className="text-base font-bold text-[#111618] dark:text-white">{stats.followers}</span>
                        <span className="text-sm text-[#5e7d87] dark:text-gray-400 font-medium">Followers</span>
                    </button>
                    <span className="text-gray-300 dark:text-gray-700 select-none">•</span>
                    <button
                        type="button"
                        onClick={() => setModalConfig({ isOpen: true, type: 'following' })}
                        className="flex items-center gap-1.5 hover:opacity-80 transition-opacity cursor-pointer"
                    >
                        <span className="text-base font-bold text-[#111618] dark:text-white">{stats.following}</span>
                        <span className="text-sm text-[#5e7d87] dark:text-gray-400 font-medium">Following</span>
                    </button>
                </section>

                {/* Stats Section - Tablet & Desktop (2x2 on md, 4 cols on xl) */}
                <section className="hidden md:grid grid-cols-2 xl:grid-cols-4 gap-4">
                    <Link
                        href="/dashboard/seller/listings"
                        className="p-5 rounded-2xl bg-gray-50/60 dark:bg-[#28292d] border border-gray-100 dark:border-gray-800 hover:border-primary/40 hover:bg-white dark:hover:bg-[#232628] transition-all group flex flex-col justify-between gap-3"
                    >
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-bold uppercase tracking-wider text-gray-400">Listings</span>
                            <div className="size-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center group-hover:scale-105 transition-transform">
                                <DynamicLucideIcon name="storefront" size={16} />
                            </div>
                        </div>
                        <div>
                            <span className="text-2xl font-black text-gray-900 dark:text-white">{stats.listings}</span>
                            <span className="block text-[11px] text-gray-400 mt-0.5">Active products</span>
                        </div>
                    </Link>

                    <button
                        type="button"
                        onClick={() => setModalConfig({ isOpen: true, type: 'followers' })}
                        className="p-5 rounded-2xl bg-gray-50/60 dark:bg-[#28292d] border border-gray-100 dark:border-gray-800 hover:border-primary/40 hover:bg-white dark:hover:bg-[#232628] transition-all group flex flex-col justify-between gap-3 text-left cursor-pointer"
                    >
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-bold uppercase tracking-wider text-gray-400">Followers</span>
                            <div className="size-8 rounded-lg bg-blue-500/10 text-blue-500 flex items-center justify-center group-hover:scale-105 transition-transform">
                                <DynamicLucideIcon name="group" size={16} />
                            </div>
                        </div>
                        <div>
                            <span className="text-2xl font-black text-gray-900 dark:text-white">{stats.followers}</span>
                            <span className="block text-[11px] text-gray-400 mt-0.5">Students following</span>
                        </div>
                    </button>

                    <button
                        type="button"
                        onClick={() => setModalConfig({ isOpen: true, type: 'following' })}
                        className="p-5 rounded-2xl bg-gray-50/60 dark:bg-[#28292d] border border-gray-100 dark:border-gray-800 hover:border-primary/40 hover:bg-white dark:hover:bg-[#232628] transition-all group flex flex-col justify-between gap-3 text-left cursor-pointer"
                    >
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-bold uppercase tracking-wider text-gray-400">Following</span>
                            <div className="size-8 rounded-lg bg-violet-500/10 text-violet-500 flex items-center justify-center group-hover:scale-105 transition-transform">
                                <DynamicLucideIcon name="person_add" size={16} />
                            </div>
                        </div>
                        <div>
                            <span className="text-2xl font-black text-gray-900 dark:text-white">{stats.following}</span>
                            <span className="block text-[11px] text-gray-400 mt-0.5">Sellers followed</span>
                        </div>
                    </button>

                    <Link
                        href="/dashboard/wallet"
                        className="p-5 rounded-2xl bg-gray-50/60 dark:bg-[#28292d] border border-gray-100 dark:border-gray-800 hover:border-primary/40 hover:bg-white dark:hover:bg-[#232628] transition-all group flex flex-col justify-between gap-3"
                    >
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-bold uppercase tracking-wider text-gray-400">Wallet</span>
                            <div className="size-8 rounded-lg bg-emerald-500/10 text-emerald-500 flex items-center justify-center group-hover:scale-105 transition-transform">
                                <DynamicLucideIcon name="account_balance_wallet" size={16} />
                            </div>
                        </div>
                        <div>
                            <span className="text-2xl font-black text-primary">₵ {wallet?.balance ? parseFloat(wallet.balance).toFixed(2) : '0.00'}</span>
                            <span className="block text-[11px] text-gray-400 mt-0.5">Available balance</span>
                        </div>
                    </Link>
                </section>

                {/* Menu List Section - Mobile & Small Tablet (< md) */}
                <section className="flex md:hidden flex-col space-y-1">
                    <Link href="/dashboard/seller/listings" className="flex items-center gap-4 p-4 rounded-xl bg-white dark:bg-[#232628] hover:bg-gray-50 dark:hover:bg-[#232628]/80 active:scale-[0.99] transition-all group border border-gray-100 dark:border-gray-800 shadow-sm">
                        <div className="flex items-center justify-center size-10 rounded-full bg-[#1daddd]/10 text-[#1daddd] group-hover:bg-[#1daddd] group-hover:text-white transition-colors duration-300">
                            <DynamicLucideIcon name="storefront" />
                        </div>
                        <span className="text-base font-semibold flex-1 text-left text-[#111618] dark:text-white">My Listings</span>
                        <DynamicLucideIcon name="chevron_right" className="text-gray-400 text-xl" />
                    </Link>
                    <Link href="/dashboard/orders" className="flex items-center gap-4 p-4 rounded-xl bg-white dark:bg-[#232628] hover:bg-gray-50 dark:hover:bg-[#232628]/80 active:scale-[0.99] transition-all group border border-gray-100 dark:border-gray-800 shadow-sm">
                        <div className="flex items-center justify-center size-10 rounded-full bg-[#1daddd]/10 text-[#1daddd] group-hover:bg-[#1daddd] group-hover:text-white transition-colors duration-300">
                            <DynamicLucideIcon name="shopping_bag" />
                        </div>
                        <span className="text-base font-semibold flex-1 text-left text-[#111618] dark:text-white">Purchased Items</span>
                        <DynamicLucideIcon name="chevron_right" className="text-gray-400 text-xl" />
                    </Link>
                    <Link href="/dashboard/wishlist" className="flex items-center gap-4 p-4 rounded-xl bg-white dark:bg-[#232628] hover:bg-gray-50 dark:hover:bg-[#232628]/80 active:scale-[0.99] transition-all group border border-gray-100 dark:border-gray-800 shadow-sm">
                        <div className="flex items-center justify-center size-10 rounded-full bg-[#1daddd]/10 text-[#1daddd] group-hover:bg-[#1daddd] group-hover:text-white transition-colors duration-300">
                            <DynamicLucideIcon name="bookmark" />
                        </div>
                        <span className="text-base font-semibold flex-1 text-left text-[#111618] dark:text-white">Saved Items</span>
                        <DynamicLucideIcon name="chevron_right" className="text-gray-400 text-xl" />
                    </Link>
                    <Link href="/dashboard/wallet" className="flex items-center gap-4 p-4 rounded-xl bg-white dark:bg-[#232628] hover:bg-gray-50 dark:hover:bg-[#232628]/80 active:scale-[0.99] transition-all group border border-gray-100 dark:border-gray-800 shadow-sm">
                        <div className="flex items-center justify-center size-10 rounded-full bg-[#1daddd]/10 text-[#1daddd] group-hover:bg-[#1daddd] group-hover:text-white transition-colors duration-300">
                            <DynamicLucideIcon name="account_balance_wallet" />
                        </div>
                        <div className="flex-1 flex flex-col text-left">
                            <span className="text-base font-semibold text-[#111618] dark:text-white">KART Wallet</span>
                            <span className="text-xs font-bold text-[#1daddd]">₵ {wallet?.balance ? parseFloat(wallet.balance).toFixed(2) : '0.00'}</span>
                        </div>
                        <DynamicLucideIcon name="chevron_right" className="text-gray-400 text-xl" />
                    </Link>
                    <Link href="/dashboard/settings" className="flex items-center gap-4 p-4 rounded-xl bg-white dark:bg-[#232628] hover:bg-gray-50 dark:hover:bg-[#232628]/80 active:scale-[0.99] transition-all group border border-gray-100 dark:border-gray-800 shadow-sm">
                        <div className="flex items-center justify-center size-10 rounded-full bg-[#1daddd]/10 text-[#1daddd] group-hover:bg-[#1daddd] group-hover:text-white transition-colors duration-300">
                            <DynamicLucideIcon name="settings" />
                        </div>
                        <span className="text-base font-semibold flex-1 text-left text-[#111618] dark:text-white">Account Settings</span>
                        <DynamicLucideIcon name="chevron_right" className="text-gray-400 text-xl" />
                    </Link>
                </section>

                {/* Menu List Section - Tablet & Desktop Grid */}
                <section className="hidden md:grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <Link href="/dashboard/seller/listings" className="flex items-center gap-4 p-4 rounded-2xl bg-white dark:bg-[#232628] hover:bg-gray-50 dark:hover:bg-[#28292d] border border-gray-100 dark:border-gray-800 transition-all group shadow-2xs">
                        <div className="flex items-center justify-center size-11 rounded-xl bg-[#1daddd]/10 text-[#1daddd] group-hover:bg-[#1daddd] group-hover:text-white transition-colors duration-300">
                            <DynamicLucideIcon name="storefront" size={20} />
                        </div>
                        <div className="flex-1 min-w-0">
                            <span className="block text-sm font-bold text-gray-900 dark:text-white">My Listings</span>
                            <span className="block text-xs text-gray-400">Manage active products, prices, and stock</span>
                        </div>
                        <DynamicLucideIcon name="chevron_right" className="text-gray-400 text-lg group-hover:translate-x-0.5 transition-transform" />
                    </Link>

                    <Link href="/dashboard/orders" className="flex items-center gap-4 p-4 rounded-2xl bg-white dark:bg-[#232628] hover:bg-gray-50 dark:hover:bg-[#28292d] border border-gray-100 dark:border-gray-800 transition-all group shadow-2xs">
                        <div className="flex items-center justify-center size-11 rounded-xl bg-[#1daddd]/10 text-[#1daddd] group-hover:bg-[#1daddd] group-hover:text-white transition-colors duration-300">
                            <DynamicLucideIcon name="shopping_bag" size={20} />
                        </div>
                        <div className="flex-1 min-w-0">
                            <span className="block text-sm font-bold text-gray-900 dark:text-white">Purchased Items</span>
                            <span className="block text-xs text-gray-400">Track delivery PIN, status, and history</span>
                        </div>
                        <DynamicLucideIcon name="chevron_right" className="text-gray-400 text-lg group-hover:translate-x-0.5 transition-transform" />
                    </Link>

                    <Link href="/dashboard/wishlist" className="flex items-center gap-4 p-4 rounded-2xl bg-white dark:bg-[#232628] hover:bg-gray-50 dark:hover:bg-[#28292d] border border-gray-100 dark:border-gray-800 transition-all group shadow-2xs">
                        <div className="flex items-center justify-center size-11 rounded-xl bg-[#1daddd]/10 text-[#1daddd] group-hover:bg-[#1daddd] group-hover:text-white transition-colors duration-300">
                            <DynamicLucideIcon name="bookmark" size={20} />
                        </div>
                        <div className="flex-1 min-w-0">
                            <span className="block text-sm font-bold text-gray-900 dark:text-white">Saved Items</span>
                            <span className="block text-xs text-gray-400">Quick access to bookmarked campus finds</span>
                        </div>
                        <DynamicLucideIcon name="chevron_right" className="text-gray-400 text-lg group-hover:translate-x-0.5 transition-transform" />
                    </Link>

                    <Link href="/dashboard/wallet" className="flex items-center gap-4 p-4 rounded-2xl bg-white dark:bg-[#232628] hover:bg-gray-50 dark:hover:bg-[#28292d] border border-gray-100 dark:border-gray-800 transition-all group shadow-2xs">
                        <div className="flex items-center justify-center size-11 rounded-xl bg-[#1daddd]/10 text-[#1daddd] group-hover:bg-[#1daddd] group-hover:text-white transition-colors duration-300">
                            <DynamicLucideIcon name="account_balance_wallet" size={20} />
                        </div>
                        <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between pr-2">
                                <span className="text-sm font-bold text-gray-900 dark:text-white">KART Wallet</span>
                                <span className="text-xs font-bold text-primary">₵ {wallet?.balance ? parseFloat(wallet.balance).toFixed(2) : '0.00'}</span>
                            </div>
                            <span className="block text-xs text-gray-400">Deposit, withdraw, and transaction history</span>
                        </div>
                        <DynamicLucideIcon name="chevron_right" className="text-gray-400 text-lg group-hover:translate-x-0.5 transition-transform" />
                    </Link>

                    <Link href="/dashboard/settings" className="flex items-center gap-4 p-4 rounded-2xl bg-white dark:bg-[#232628] hover:bg-gray-50 dark:hover:bg-[#28292d] border border-gray-100 dark:border-gray-800 transition-all group shadow-2xs">
                        <div className="flex items-center justify-center size-11 rounded-xl bg-[#1daddd]/10 text-[#1daddd] group-hover:bg-[#1daddd] group-hover:text-white transition-colors duration-300">
                            <DynamicLucideIcon name="settings" size={20} />
                        </div>
                        <div className="flex-1 min-w-0">
                            <span className="block text-sm font-bold text-gray-900 dark:text-white">Account Settings</span>
                            <span className="block text-xs text-gray-400">Security, 2FA, phone verification, and preferences</span>
                        </div>
                        <DynamicLucideIcon name="chevron_right" className="text-gray-400 text-lg group-hover:translate-x-0.5 transition-transform" />
                    </Link>

                    <Link href="/dashboard/seller" className="flex items-center gap-4 p-4 rounded-2xl bg-primary text-white hover:brightness-110 transition-all group shadow-md shadow-primary/20">
                        <div className="flex items-center justify-center size-11 rounded-xl bg-white/20 text-white">
                            <DynamicLucideIcon name="store" size={20} />
                        </div>
                        <div className="flex-1 min-w-0">
                            <span className="block text-sm font-bold text-white">Seller Dashboard</span>
                            <span className="block text-xs text-white/80">View revenue analytics, orders, and promotion tools</span>
                        </div>
                        <DynamicLucideIcon name="arrow_forward" className="text-white text-lg group-hover:translate-x-0.5 transition-transform" />
                    </Link>
                </section>

                {/* Switch to Seller Dashboard - Mobile & Small Tablet (< md) */}
                <section className="mt-2 pb-6 md:hidden">
                    <Link href="/dashboard/seller" className="w-full relative overflow-hidden rounded-xl h-14 bg-[#1daddd] text-white text-base font-bold hover:brightness-110 active:scale-[0.98] transition-all shadow-lg shadow-[#1daddd]/20 flex items-center justify-center gap-2">
                        <DynamicLucideIcon name="store" />
                        <span>Switch to Seller Dashboard</span>
                    </Link>
                </section>
            </main>

            <FollowersListModal
                isOpen={modalConfig.isOpen}
                onClose={() => setModalConfig({ ...modalConfig, isOpen: false })}
                userId={user?.id}
                type={modalConfig.type}
                title={modalConfig.type === 'followers' ? 'My Followers' : 'Following'}
            />
        </div>
        </DesktopDashboardShell>
    );
}
