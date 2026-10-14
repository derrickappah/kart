'use client';

import Link from 'next/link';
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
        <div className="w-full">
            {/* Desktop Dashboard Shell (lg:) */}
            <div className="hidden lg:block max-w-7xl mx-auto px-6 py-8">
                <div className="grid grid-cols-12 gap-8 items-start">
                    {/* Left Sub-nav Sidebar */}
                    <aside className="col-span-3 sticky top-24 space-y-6">
                        {/* User Summary Card */}
                        <div className="bg-white dark:bg-[#242428] border border-gray-100 dark:border-gray-800 rounded-3xl p-5 shadow-sm flex items-center gap-3.5">
                            <UserAvatar
                                user={profile || user}
                                className="size-12 rounded-full ring-2 ring-primary/20"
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

                        {/* Navigation Groups */}
                        <div className="bg-white dark:bg-[#242428] border border-gray-100 dark:border-gray-800 rounded-3xl p-4 shadow-sm space-y-6">
                            {navItems.map((group) => (
                                <div key={group.group} className="space-y-1.5">
                                    <h4 className="px-3 text-[11px] font-black uppercase tracking-wider text-gray-400">
                                        {group.group}
                                    </h4>
                                    <div className="space-y-0.5">
                                        {group.items.map((item) => {
                                            const active = isActive(item.href);
                                            return (
                                                <Link
                                                    key={item.href}
                                                    href={item.href}
                                                    className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all ${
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
                                                    <span>{item.label}</span>
                                                </Link>
                                            );
                                        })}
                                    </div>
                                </div>
                            ))}

                            {/* Create Listing Button */}
                            <div className="pt-2 border-t border-gray-100 dark:border-gray-800">
                                <Link
                                    href="/dashboard/seller/create"
                                    className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-xs font-black uppercase tracking-wider shadow-sm hover:opacity-90 active:scale-95 transition-all"
                                >
                                    <DynamicLucideIcon name="add" size={16} />
                                    <span>Post New Item</span>
                                </Link>
                            </div>
                        </div>
                    </aside>

                    {/* Right Main Content */}
                    <div className="col-span-9 min-w-0">
                        {children}
                    </div>
                </div>
            </div>

            {/* Mobile / Tablet View (< lg: strictly preserved) */}
            <div className="block lg:hidden">
                {children}
            </div>
        </div>
    );
}
