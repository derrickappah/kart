'use client';

import Link from 'next/link';
import InstantLink from '../InstantLink';
import { usePathname } from 'next/navigation';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import UserAvatar from '@/components/UserAvatar';

const navItems = [
    {
        group: 'Seller Tools',
        items: [
            { href: '/dashboard/seller', label: 'Overview', icon: 'dashboard' },
            { href: '/dashboard/seller/listings', label: 'My Listings', icon: 'storefront' },
            { href: '/dashboard/seller/orders', label: 'Seller Orders', icon: 'local_shipping' },
            { href: '/dashboard/seller/promotions', label: 'Promotions', icon: 'campaign' },
            { href: '/dashboard/seller/analytics', label: 'Analytics', icon: 'insights' },
        ]
    },
    {
        group: 'Account & Orders',
        items: [
            { href: '/dashboard/orders', label: 'My Purchases', icon: 'shopping_bag' },
            { href: '/dashboard/wallet', label: 'Wallet', icon: 'account_balance_wallet' },
            { href: '/profile', label: 'Profile', icon: 'account_circle' },
            { href: '/dashboard/settings', label: 'Settings', icon: 'settings' },
        ]
    }
];

export default function DesktopDashboardShell({ children, user = null, profile = null }) {
    const pathname = usePathname();

    const isActive = (href) => {
        if (href === '/dashboard/seller') {
            return pathname === '/dashboard/seller';
        }
        return pathname?.startsWith(href);
    };

    return (
        <div className="w-full h-full md:h-full md:overflow-hidden">
            {/* Tablet & Desktop Edge-to-Edge Split View (md: and above) */}
            <div className="hidden md:flex w-full h-full overflow-hidden bg-white dark:bg-[#242428]">
                {/* Left Sub-nav Sidebar - Compact on md tablets, wider on lg+ */}
                <aside className="w-56 lg:w-72 xl:w-80 shrink-0 h-full border-r border-gray-100 dark:border-gray-800 bg-white dark:bg-[#242428] flex flex-col select-none">
                    {/* User Summary Pinned Header */}
                    <div className="p-4 lg:p-5 border-b border-gray-100 dark:border-gray-800 shrink-0 flex items-center gap-3">
                        <UserAvatar
                            user={profile || user}
                            className="size-10 lg:size-11 rounded-full ring-2 ring-primary/20"
                        />
                        <div className="flex-1 min-w-0">
                            <h3 className="text-sm font-bold text-gray-900 dark:text-white truncate">
                                {profile?.display_name || user?.user_metadata?.display_name || user?.email?.split('@')[0] || 'My Account'}
                            </h3>
                            <p className="text-xs text-gray-400 truncate">
                                {profile?.campus || user?.email}
                            </p>
                        </div>
                    </div>

                    {/* Scrollable Navigation Groups */}
                    <div className="flex-1 overflow-y-auto px-3 lg:px-4 py-4 lg:py-5 space-y-6 no-scrollbar">
                        {navItems.map((group) => (
                            <div key={group.group} className="space-y-1.5">
                                <h4 className="px-3 text-[11px] font-black uppercase tracking-wider text-gray-400">
                                    {group.group}
                                </h4>
                                <div className="space-y-0.5">
                                    {group.items.map((item) => {
                                        const active = isActive(item.href);
                                        return (
                                            <InstantLink
                                                key={item.href}
                                                href={item.href}
                                                prefetch={true}
                                                className={`flex items-center gap-3 px-3 lg:px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all ${
                                                    active
                                                        ? 'bg-primary text-white shadow-sm shadow-primary/20'
                                                        : 'text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800/60 hover:text-gray-900 dark:hover:text-white'
                                                }`}
                                            >
                                                <DynamicLucideIcon
                                                    name={item.icon}
                                                    size={18}
                                                    className={active ? 'text-white' : 'text-gray-400'}
                                                />
                                                <span className="truncate">{item.label}</span>
                                            </InstantLink>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* Pinned Bottom CTA */}
                    <div className="p-3 lg:p-4 border-t border-gray-100 dark:border-gray-800 shrink-0">
                        <InstantLink
                            href="/dashboard/seller/create"
                            prefetch={true}
                            className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-xs font-black uppercase tracking-wider shadow-sm hover:opacity-90 active:scale-95 transition-all"
                        >
                            <DynamicLucideIcon name="add" size={16} />
                            <span>Post New Item</span>
                        </InstantLink>
                    </div>
                </aside>

                {/* Right Main Content (Fluid edge-to-edge, independently scrollable) */}
                <div className="flex-1 min-w-0 h-full overflow-y-auto px-4 md:px-6 xl:px-10 py-4 md:py-6 pb-8 lg:pb-6">
                    {children}
                </div>
            </div>

            {/* Mobile & Small Tablet View (< md) */}
            <div className="block md:hidden">
                {children}
            </div>
        </div>
    );
}
