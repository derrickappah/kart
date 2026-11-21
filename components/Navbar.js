'use client';

import { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import InstantLink from './InstantLink';
import { clearAllUserCaches } from '@/lib/clientCache';
import { usePathname, useRouter } from 'next/navigation';
import useSWR from 'swr';
import SearchBar from './SearchBar';
import NotificationBell from './NotificationBell';
import UserAvatar from './UserAvatar';
import DynamicLucideIcon from './DynamicLucideIcon';
import { useUnreadMessagesCount } from '@/app/hooks/useUnreadMessagesCount';
import { createClient } from '../utils/supabase/client';
import { getNormalizedPathname, isHomeRoute } from '@/utils/route';

export default function Navbar({ user, profile: initialProfile }) {
    const rawPathname = usePathname();
    const pathname = getNormalizedPathname(rawPathname);
    const router = useRouter();
    const isHomePage = isHomeRoute(rawPathname);
    const [isScrolled, setIsScrolled] = useState(false);
    const fillRef = useRef(null);
    const solidRef = useRef(false);
    const [profileMenuOpen, setProfileMenuOpen] = useState(false);
    const profileMenuRef = useRef(null);

    const [searchExpanded, setSearchExpanded] = useState(false);
    const [desktopSearchQuery, setDesktopSearchQuery] = useState('');
    const searchContainerRef = useRef(null);
    const searchInputRef = useRef(null);

    const [navSearchQuery, setNavSearchQuery] = useState('');

    const { unreadCount } = useUnreadMessagesCount(user);
    const supabase = createClient();

    // Fetch user profile (avatar_url, display_name) directly from profiles table
    const { data: profile } = useSWR(
        user?.id ? ['navbar-profile', user.id] : null,
        async ([_, id]) => {
            const { data } = await supabase
                .from('profiles')
                .select('avatar_url, display_name, username')
                .eq('id', id)
                .single();
            return data;
        },
        {
            fallbackData: initialProfile || (user?.avatar_url ? user : null),
            revalidateOnFocus: false,
            dedupingInterval: 60000,
        }
    );

    const activeProfile = profile || initialProfile || user;
    const avatarUrl = activeProfile?.avatar_url || user?.avatar_url || user?.user_metadata?.avatar_url || null;
    const displayName = activeProfile?.display_name || user?.display_name || user?.user_metadata?.display_name || user?.email?.split('@')[0];

    useEffect(() => {
        if (!isHomePage) {
            solidRef.current = false;
            setIsScrolled(false);
            if (fillRef.current) fillRef.current.style.opacity = '1';
            return;
        }

        // The hero sits under the bar for its whole height (~380-480px), so the
        // bar can be transparent for all of it and only fill in once the hero has
        // scrolled away. Using the hero as the trigger (instead of "y <= 20px")
        // means the fade is already finished by the time you reach the top,
        // instead of starting after you have arrived. The second threshold adds
        // hysteresis so the bar cannot flicker at the boundary.
        const TRANSPARENT_AT = 280;
        const SOLID_AT = 300;

        // The fill's opacity is written straight to the DOM instead of going
        // through React: a React commit is 1-3 frames (or a scheduler task)
        // behind the scroll event, which pushed the fade to *after* the arrival
        // at the top. The React state below only drives the icon colours, where a
        // frame of lag is invisible because those already fade via
        // transition-colors.
        const apply = (force = false) => {
            const y = typeof window !== 'undefined' ? window.scrollY : 0;
            const solid = solidRef.current ? y > TRANSPARENT_AT : y > SOLID_AT;
            if (!force && solid === solidRef.current) return;
            solidRef.current = solid;
            if (fillRef.current) fillRef.current.style.opacity = solid ? '1' : '0';
            setIsScrolled(solid);
        };
        const handleScroll = () => apply(false);

        // Force initial synchronization with actual scroll position on mount
        apply(true);
        window.addEventListener('scroll', handleScroll, { passive: true });
        window.addEventListener('resize', handleScroll, { passive: true });
        return () => {
            window.removeEventListener('scroll', handleScroll);
            window.removeEventListener('resize', handleScroll);
        };
    }, [isHomePage]);

    // Close profile dropdown on outside click or route change
    useEffect(() => {
        const handleClickOutside = (e) => {
            if (profileMenuRef.current && !profileMenuRef.current.contains(e.target)) {
                setProfileMenuOpen(false);
            }
            if (searchContainerRef.current && !searchContainerRef.current.contains(e.target)) {
                setSearchExpanded(false);
            }
        };

        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                setProfileMenuOpen(false);
                setSearchExpanded(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, []);

    useEffect(() => {
        setProfileMenuOpen(false);
        setSearchExpanded(false);
        setNavSearchQuery('');
    }, [pathname]);

    // Check if we are on a product details page
    const isProductPage = pathname?.startsWith('/marketplace/') && pathname !== '/marketplace/categories';
    const isMarketplacePage = pathname === '/marketplace';
    const isMessagesPage = pathname === '/dashboard/messages';
    const isWishlistPage = pathname === '/dashboard/wishlist';
    const isNotificationsPage = pathname === '/dashboard/notifications';
    const isOrdersPage = pathname === '/dashboard/orders';
    const isSellerListingsPage = pathname === '/dashboard/seller/listings';

    const isTopBarSearchPage = isMessagesPage || isWishlistPage || isNotificationsPage || isOrdersPage || isSellerListingsPage;

    const getTopBarSearchPlaceholder = () => {
        if (isMessagesPage) return 'Search conversations...';
        if (isWishlistPage) return 'Search saved items...';
        if (isNotificationsPage) return 'Search notifications...';
        if (isOrdersPage) return 'Search your orders...';
        if (isSellerListingsPage) return 'Search your listings...';
        return 'Search...';
    };

    const getSearchEventName = () => {
        if (isMessagesPage) return 'kart:messages-search';
        if (isWishlistPage) return 'kart:wishlist-search';
        if (isNotificationsPage) return 'kart:notifications-search';
        if (isOrdersPage) return 'kart:orders-search';
        if (isSellerListingsPage) return 'kart:seller-listings-search';
        return null;
    };

    const isTransparent = isHomePage && !isScrolled;

    const handleDesktopSearchSubmit = (e) => {
        e.preventDefault();
        const trimmed = desktopSearchQuery.trim();
        if (trimmed) {
            router.push(`/marketplace?search=${encodeURIComponent(trimmed)}`);
        } else {
            router.push('/marketplace');
        }
    };

    const handleSignOut = async () => {
        clearAllUserCaches();
        await supabase.auth.signOut();
        setProfileMenuOpen(false);
        router.push('/login');
        router.refresh();
    };

    const handleNavSearchChange = (val) => {
        setNavSearchQuery(val);
        const eventName = getSearchEventName();
        if (typeof window !== 'undefined' && eventName) {
            window.dispatchEvent(new CustomEvent(eventName, { detail: { query: val } }));
        }
    };

    const isActive = (path) => {
        if (path === '/') return pathname === '/';
        return pathname?.startsWith(path);
    };

    return (
        <header
            className={`fixed top-0 left-0 right-0 z-50 ${isProductPage ? 'hidden lg:flex' : 'flex'} items-center justify-center h-16`}
        >
            {/*
                Scroll fill lives on its own composited layer. Fading its opacity
                (instead of swapping colours on the header) keeps the background,
                blur, border and shadow perfectly in sync, and opacity fades are
                GPU-composited so returning to the top is as quick as leaving it.
            */}
            <div
                ref={fillRef}
                aria-hidden="true"
                style={{ opacity: isTransparent ? 0 : 1 }}
                className="pointer-events-none absolute inset-0 -z-10 border-b border-gray-100 bg-white/95 shadow-sm backdrop-blur-md transition-opacity duration-100 ease-out motion-reduce:duration-0 dark:border-gray-800 dark:bg-[#242428]/95"
            />
            {/* MOBILE & TABLET NAVBAR (< lg): Full-width responsive bar for phones & tablets */}
            {!isProductPage && (
                <div className="flex lg:hidden items-center justify-between w-full max-w-5xl px-3 sm:px-6 md:px-8 h-full">
                    {isMarketplacePage ? (
                        <div className="w-full">
                            <SearchBar placeholder="Search campus finds" showFilter={true} />
                        </div>
                    ) : isTopBarSearchPage ? (
                        <div className="w-full">
                            <SearchBar
                                placeholder={getTopBarSearchPlaceholder()}
                                showFilter={true}
                                hideFilter={true}
                                value={navSearchQuery}
                                onChange={handleNavSearchChange}
                                rightContent={<NotificationBell isTransparent={false} />}
                            />
                        </div>
                    ) : (
                        <>
                            <InstantLink href="/" className="flex items-center pl-1">
                                <Image
                                    src="/logo.png"
                                    alt="KART Logo"
                                    width={95}
                                    height={38}
                                    style={{ width: '95px', height: 'auto' }}
                                    className={`object-contain transition duration-200 ${
                                        isTransparent ? 'drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)]' : ''
                                    }`}
                                    priority
                                />
                            </InstantLink>
                            <div className="flex items-center gap-2 pr-1">
                                <NotificationBell isTransparent={isTransparent} />
                            </div>
                        </>
                    )}
                </div>
            )}

            {/* DESKTOP NAVBAR (>= lg) */}
            <div className="hidden lg:flex items-center justify-between w-full max-w-7xl px-4 sm:px-6 lg:px-8 h-full gap-4 xl:gap-8">
                {/* Brand Logo & Main Nav Links */}
                <div className="flex items-center gap-4 xl:gap-8 shrink-0">
                    <InstantLink href="/" className="flex items-center group">
                        <Image
                            src="/logo.png"
                            alt="KART Logo"
                            width={110}
                            height={42}
                            style={{ width: '110px', height: 'auto' }}
                            className="object-contain transition-transform duration-200 group-hover:scale-105"
                            priority
                        />
                    </InstantLink>

                    <nav className="flex items-center gap-1" aria-label="Desktop Navigation">
                        <InstantLink
                            href="/marketplace"
                            prefetch={true}
                            className={`h-10 px-3.5 rounded-xl text-sm font-bold transition-colors flex items-center justify-center ${
                                isActive('/marketplace')
                                    ? 'text-primary bg-primary/10'
                                    : 'text-gray-700 dark:text-gray-200 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800'
                            }`}
                        >
                            Shop
                        </InstantLink>
                        <InstantLink
                            href="/marketplace/categories"
                            prefetch={true}
                            className={`h-10 px-3.5 rounded-xl text-sm font-bold transition-colors flex items-center justify-center ${
                                isActive('/marketplace/categories')
                                    ? 'text-primary bg-primary/10'
                                    : 'text-gray-700 dark:text-gray-200 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800'
                            }`}
                        >
                            Categories
                        </InstantLink>
                    </nav>
                </div>

                {/* Right Action Icons, Search & User Account */}
                <div className="flex items-center gap-3 shrink-0">
                    {/* Expandable Search Container: Smooth cubic-bezier width transition like mobile, zero blue outlines */}
                    <form
                        ref={searchContainerRef}
                        onSubmit={handleDesktopSearchSubmit}
                        onClick={() => {
                            if (!searchExpanded) {
                                setSearchExpanded(true);
                                setTimeout(() => searchInputRef.current?.focus(), 150);
                            }
                        }}
                        className={`relative flex items-center h-10 rounded-full transition-all duration-500 [transition-timing-function:cubic-bezier(0.4,0,0.2,1)] shrink-0 ${
                            searchExpanded
                                ? 'w-72 xl:w-96 bg-slate-100/90 dark:bg-[#2d2d32] border border-gray-200 dark:border-gray-700 shadow-[0_16px_40px_rgba(0,0,0,0.18)] dark:shadow-[0_16px_40px_rgba(0,0,0,0.7)] px-3'
                                : 'w-10 bg-slate-100/80 dark:bg-[#2d2d32] hover:bg-slate-200/80 dark:hover:bg-[#38383e] border border-transparent cursor-pointer justify-center'
                        }`}
                        role="search"
                        aria-label="Search marketplace listings"
                    >
                        {/* Search Icon / Submit (perfectly centered when collapsed) */}
                        <button
                            type={searchExpanded ? 'submit' : 'button'}
                            aria-label="Search campus marketplace"
                            title="Search"
                            className={`size-10 flex items-center justify-center shrink-0 text-gray-500 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white transition-colors cursor-pointer ${
                                searchExpanded ? '-ml-1 mr-1.5' : ''
                            }`}
                        >
                            <DynamicLucideIcon name="search" size={20} />
                        </button>

                        {/* Input Field (Fades in during expansion, zero blue rings/outlines) */}
                        <div
                            className={`items-center min-w-0 transition-opacity duration-300 ${
                                searchExpanded
                                    ? 'flex flex-1 opacity-100 pointer-events-auto delay-100'
                                    : 'hidden w-0 max-w-0 opacity-0 pointer-events-none'
                            }`}
                        >
                            <input
                                ref={searchInputRef}
                                type="text"
                                value={desktopSearchQuery}
                                onChange={(e) => setDesktopSearchQuery(e.target.value)}
                                placeholder="Search campus finds, books, tech"
                                disabled={!searchExpanded}
                                className="w-full bg-transparent text-sm font-medium text-gray-900 placeholder-gray-400 dark:text-white border-0 p-0 outline-none focus:outline-none focus:ring-0 focus:ring-transparent focus:border-transparent focus-visible:outline-none focus-visible:ring-0 shadow-none focus:shadow-none"
                                style={{ outline: 'none', boxShadow: 'none', border: 'none' }}
                            />
                            {desktopSearchQuery && (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setDesktopSearchQuery('');
                                        searchInputRef.current?.focus();
                                    }}
                                    className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors shrink-0 mr-1"
                                    aria-label="Clear text"
                                >
                                    <DynamicLucideIcon name="close" size={14} />
                                </button>
                            )}
                        </div>

                        {/* Cancel Button (Smooth mobile-style Cancel action) */}
                        <div
                            className={`shrink-0 transition-all duration-300 ${
                                searchExpanded
                                    ? 'max-w-[65px] opacity-100 ml-1'
                                    : 'hidden max-w-0 opacity-0 pointer-events-none'
                            }`}
                        >
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setSearchExpanded(false);
                                    setDesktopSearchQuery('');
                                }}
                                className="text-xs font-semibold text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white transition-colors whitespace-nowrap px-1 py-1"
                            >
                                Cancel
                            </button>
                        </div>
                    </form>

                    {/* Post Listing CTA */}
                    <InstantLink
                        href="/dashboard/seller/create"
                        prefetch={true}
                        className="h-10 px-4 rounded-xl bg-primary hover:bg-primary-dark text-white font-bold text-sm shadow-sm transition-all active:scale-95 shrink-0 flex items-center justify-center gap-2"
                    >
                        <DynamicLucideIcon name="add" size={18} />
                        <span>Sell Item</span>
                    </InstantLink>

                    {/* Chat with Unread Badge */}
                    <InstantLink
                        href="/dashboard/messages"
                        prefetch={true}
                        className="relative size-10 flex items-center justify-center rounded-xl text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors shrink-0"
                        aria-label={unreadCount > 0 ? `Messages (${unreadCount} unread)` : 'Messages'}
                    >
                        <DynamicLucideIcon name="chat_bubble" size={22} />
                        {unreadCount > 0 && (
                            <span className="absolute -top-1 -right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white shadow-sm ring-2 ring-white dark:ring-[#242428]">
                                {unreadCount > 99 ? '99+' : unreadCount}
                            </span>
                        )}
                    </InstantLink>

                    {/* Notification Bell */}
                    <div className="relative size-10 flex items-center justify-center shrink-0">
                        <NotificationBell isTransparent={false} />
                    </div>

                    {/* Divider */}
                    <div className="h-6 w-px bg-gray-200 dark:bg-gray-700 shrink-0 self-center" />

                    {/* User Profile Menu or Guest Actions */}
                    {user ? (
                        <div className="relative shrink-0 flex items-center" ref={profileMenuRef}>
                            <button
                                type="button"
                                onClick={() => setProfileMenuOpen((prev) => !prev)}
                                aria-expanded={profileMenuOpen}
                                aria-label="Open user menu"
                                className="h-10 flex items-center justify-center gap-2.5 px-2.5 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors active:scale-95 shrink-0"
                            >
                                <UserAvatar
                                    src={avatarUrl}
                                    user={activeProfile}
                                    className="size-8 rounded-full ring-2 ring-primary/30 shrink-0"
                                />
                                <span className="text-sm font-bold text-gray-900 dark:text-white max-w-[120px] truncate leading-none">
                                    {displayName}
                                </span>
                                <DynamicLucideIcon
                                    name="expand_more"
                                    size={18}
                                    className={`text-gray-500 transition-transform duration-200 shrink-0 ${
                                        profileMenuOpen ? 'rotate-180' : ''
                                    }`}
                                />
                            </button>

                            {/* Dropdown Menu */}
                            {profileMenuOpen && (
                                <div className="absolute right-0 top-full mt-2 w-56 rounded-2xl bg-white dark:bg-[#2d2d32] border border-gray-100 dark:border-gray-800 shadow-xl py-2 z-50 animate-in fade-in zoom-in-95 duration-150">
                                    <div className="px-4 py-2 border-b border-gray-100 dark:border-gray-800">
                                        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider">Signed in as</p>
                                        <p className="text-sm font-bold text-gray-900 dark:text-white truncate mt-0.5">{displayName}</p>
                                        <p className="text-xs text-gray-500 dark:text-gray-400 truncate mt-0.5">{user.email}</p>
                                    </div>

                                    <div className="py-1">
                                        <InstantLink
                                            href="/profile"
                                            prefetch={true}
                                            className="flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                                        >
                                            <DynamicLucideIcon name="account_circle" size={18} className="text-gray-400" />
                                            <span>My Profile</span>
                                        </InstantLink>
                                        <InstantLink
                                            href="/dashboard/seller"
                                            prefetch={true}
                                            className="flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                                        >
                                            <DynamicLucideIcon name="storefront" size={18} className="text-gray-400" />
                                            <span>Seller Hub</span>
                                        </InstantLink>
                                        <InstantLink
                                            href="/dashboard/orders"
                                            prefetch={true}
                                            className="flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                                        >
                                            <DynamicLucideIcon name="shopping_bag" size={18} className="text-gray-400" />
                                            <span>My Orders</span>
                                        </InstantLink>
                                        <InstantLink
                                            href="/dashboard/wallet"
                                            prefetch={true}
                                            className="flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                                        >
                                            <DynamicLucideIcon name="account_balance_wallet" size={18} className="text-gray-400" />
                                            <span>Wallet</span>
                                        </InstantLink>
                                        <InstantLink
                                            href="/dashboard/settings"
                                            prefetch={true}
                                            className="flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                                        >
                                            <DynamicLucideIcon name="settings" size={18} className="text-gray-400" />
                                            <span>Settings</span>
                                        </InstantLink>
                                    </div>

                                    <div className="pt-1 border-t border-gray-100 dark:border-gray-800">
                                        <button
                                            type="button"
                                            onClick={handleSignOut}
                                            className="w-full flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/20 transition-colors text-left"
                                        >
                                            <DynamicLucideIcon name="logout" size={18} className="text-red-500" />
                                            <span>Sign Out</span>
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="flex items-center gap-2 shrink-0">
                            {/*
                                Sized placeholders, and the guest buttons behind
                                `guest-only`. CSS picks one from the pre-paint
                                `has-session` hint so a signed-in refresh shows
                                the right shape instead of "Sign In" and a jump.
                            */}
                            <span aria-hidden="true" className="session-only inline-block h-10 w-10 rounded-xl bg-gray-100 dark:bg-gray-800 animate-pulse" />
                            <span aria-hidden="true" className="session-only inline-block h-10 w-10 rounded-xl bg-gray-100 dark:bg-gray-800 animate-pulse" />
                            <span aria-hidden="true" className="session-only inline-block h-10 w-[165px] rounded-full bg-gray-100 dark:bg-gray-800 animate-pulse" />
                            <div className="guest-only flex items-center gap-2">
                                <InstantLink
                                    href="/login"
                                    prefetch={true}
                                    className="h-10 px-4 rounded-xl text-sm font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors flex items-center justify-center"
                                >
                                    Sign In
                                </InstantLink>
                                <InstantLink
                                    href="/signup"
                                    prefetch={true}
                                    className="h-10 px-4 rounded-xl bg-gray-900 text-white dark:bg-white dark:text-gray-900 text-sm font-bold shadow-sm hover:opacity-90 transition-opacity flex items-center justify-center"
                                >
                                    Get Started
                                </InstantLink>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </header>
    );
}
