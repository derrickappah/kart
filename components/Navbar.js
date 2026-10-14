'use client';

import { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import SearchBar from './SearchBar';
import NotificationBell from './NotificationBell';
import UserAvatar from './UserAvatar';
import DynamicLucideIcon from './DynamicLucideIcon';
import { useUnreadMessagesCount } from '@/app/hooks/useUnreadMessagesCount';
import { createClient } from '../utils/supabase/client';

export default function Navbar({ user }) {
    const pathname = usePathname();
    const router = useRouter();
    const isHomePage = pathname === '/';
    const [isScrolled, setIsScrolled] = useState(false);
    const [profileMenuOpen, setProfileMenuOpen] = useState(false);
    const profileMenuRef = useRef(null);

    const [searchExpanded, setSearchExpanded] = useState(false);
    const [desktopSearchQuery, setDesktopSearchQuery] = useState('');
    const searchContainerRef = useRef(null);
    const searchInputRef = useRef(null);

    const { unreadCount } = useUnreadMessagesCount(user);
    const supabase = createClient();

    useEffect(() => {
        if (!isHomePage) {
            setIsScrolled(false);
            return;
        }

        const handleScroll = () => {
            setIsScrolled(window.scrollY > 20);
        };

        handleScroll();
        window.addEventListener('scroll', handleScroll, { passive: true });
        return () => window.removeEventListener('scroll', handleScroll);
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
    }, [pathname]);

    // Check if we are on a product details page
    const isProductPage = pathname?.startsWith('/marketplace/') && pathname !== '/marketplace/categories';
    const isMarketplacePage = pathname === '/marketplace';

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
        await supabase.auth.signOut();
        setProfileMenuOpen(false);
        router.push('/login');
        router.refresh();
    };

    const isActive = (path) => {
        if (path === '/') return pathname === '/';
        return pathname?.startsWith(path);
    };

    return (
        <header
            className={`fixed top-0 left-0 right-0 z-50 flex items-center justify-center h-16 transition-colors duration-300 ease-in-out ${
                isTransparent
                    ? 'bg-transparent lg:bg-white/95 lg:dark:bg-[#242428]/95 border-b border-transparent lg:border-gray-100 lg:dark:border-gray-800 shadow-none lg:shadow-sm'
                    : 'bg-white/95 dark:bg-[#242428]/95 backdrop-blur-md border-b border-gray-100 dark:border-gray-800 shadow-sm'
            }`}
        >
            {/* MOBILE & TABLET NAVBAR (< lg): Strictly preserved */}
            {!isProductPage && (
                <div className="flex lg:hidden items-center justify-between w-full max-w-md px-3 h-full">
                    {isMarketplacePage ? (
                        <div className="w-full">
                            <SearchBar placeholder="Search campus finds..." showFilter={true} />
                        </div>
                    ) : (
                        <>
                            <Link href="/" className="flex items-center pl-1">
                                <Image
                                    src="/logo.png"
                                    alt="KART Logo"
                                    width={95}
                                    height={38}
                                    style={{ width: '95px', height: 'auto' }}
                                    className={`object-contain transition-all duration-300 ${
                                        isTransparent ? 'drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)]' : ''
                                    }`}
                                    priority
                                />
                            </Link>
                            <div className="flex items-center gap-2 pr-1">
                                <NotificationBell isTransparent={isTransparent} />
                            </div>
                        </>
                    )}
                </div>
            )}

            {/* DESKTOP NAVBAR (>= lg) */}
            <div className="hidden lg:flex items-center justify-between w-full max-w-7xl px-4 sm:px-6 lg:px-8 h-full gap-8">
                {/* Brand Logo & Main Nav Links */}
                <div className="flex items-center gap-8 shrink-0">
                    <Link href="/" className="flex items-center group">
                        <Image
                            src="/logo.png"
                            alt="KART Logo"
                            width={110}
                            height={42}
                            style={{ width: '110px', height: 'auto' }}
                            className="object-contain transition-transform duration-200 group-hover:scale-105"
                            priority
                        />
                    </Link>

                    <nav className="flex items-center gap-1" aria-label="Desktop Navigation">
                        <Link
                            href="/marketplace"
                            className={`px-3.5 py-2 rounded-xl text-sm font-bold transition-colors ${
                                isActive('/marketplace')
                                    ? 'text-primary bg-primary/10'
                                    : 'text-gray-700 dark:text-gray-200 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800'
                            }`}
                        >
                            Shop
                        </Link>
                        <Link
                            href="/marketplace/categories"
                            className={`px-3.5 py-2 rounded-xl text-sm font-bold transition-colors ${
                                isActive('/marketplace/categories')
                                    ? 'text-primary bg-primary/10'
                                    : 'text-gray-700 dark:text-gray-200 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800'
                            }`}
                        >
                            Categories
                        </Link>
                    </nav>
                </div>

                {/* Right Action Icons, Search & User Account */}
                <div className="flex items-center gap-3 shrink-0">
                    {/* Expandable Search Button */}
                    <div ref={searchContainerRef} className="relative flex items-center">
                        {!searchExpanded ? (
                            <button
                                type="button"
                                onClick={() => {
                                    setSearchExpanded(true);
                                    setTimeout(() => searchInputRef.current?.focus(), 60);
                                }}
                                aria-label="Search campus marketplace"
                                title="Search"
                                className="size-10 flex items-center justify-center rounded-xl text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-primary transition-all active:scale-95"
                            >
                                <DynamicLucideIcon name="search" size={20} />
                            </button>
                        ) : (
                            <form
                                onSubmit={handleDesktopSearchSubmit}
                                className="relative flex items-center w-72 xl:w-96 h-10 bg-gray-100 dark:bg-[#2d2d32] rounded-2xl px-3 transition-all duration-300 animate-in fade-in zoom-in-95 ring-1 ring-gray-200 dark:ring-gray-700 focus-within:ring-2 focus-within:ring-primary focus-within:bg-white dark:focus-within:bg-[#242428] shadow-sm"
                            >
                                <button
                                    type="submit"
                                    aria-label="Submit search"
                                    className="text-gray-400 hover:text-primary transition-colors mr-2 shrink-0 flex items-center justify-center"
                                >
                                    <DynamicLucideIcon name="search" size={18} />
                                </button>
                                <input
                                    ref={searchInputRef}
                                    type="text"
                                    value={desktopSearchQuery}
                                    onChange={(e) => setDesktopSearchQuery(e.target.value)}
                                    placeholder="Search campus finds, books, tech..."
                                    className="w-full bg-transparent text-sm text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none"
                                />
                                {desktopSearchQuery && (
                                    <button
                                        type="button"
                                        onClick={() => setDesktopSearchQuery('')}
                                        className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors mr-1"
                                        aria-label="Clear text"
                                    >
                                        <DynamicLucideIcon name="close" size={14} />
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSearchExpanded(false);
                                        setDesktopSearchQuery('');
                                    }}
                                    className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors"
                                    aria-label="Close search"
                                >
                                    <DynamicLucideIcon name="close" size={16} />
                                </button>
                            </form>
                        )}
                    </div>
                    {/* Post Listing CTA */}
                    <Link
                        href="/dashboard/seller/create"
                        className="flex items-center gap-2 px-4 py-2 rounded-xl bg-primary hover:bg-primary-dark text-white font-bold text-sm shadow-sm transition-all active:scale-95 shrink-0"
                    >
                        <DynamicLucideIcon name="add" size={18} />
                        <span>Sell Item</span>
                    </Link>

                    {/* Chat with Unread Badge */}
                    <Link
                        href="/dashboard/messages"
                        className="relative p-2.5 rounded-xl text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                        aria-label={unreadCount > 0 ? `Messages (${unreadCount} unread)` : 'Messages'}
                    >
                        <DynamicLucideIcon name="chat_bubble" size={22} />
                        {unreadCount > 0 && (
                            <span className="absolute 1 top-1 right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white shadow-sm ring-2 ring-white dark:ring-[#242428]">
                                {unreadCount > 99 ? '99+' : unreadCount}
                            </span>
                        )}
                    </Link>

                    {/* Notification Bell */}
                    <div className="relative">
                        <NotificationBell isTransparent={false} />
                    </div>

                    {/* Divider */}
                    <div className="h-6 w-px bg-gray-200 dark:bg-gray-800" />

                    {/* User Profile Menu or Guest Actions */}
                    {user ? (
                        <div className="relative" ref={profileMenuRef}>
                            <button
                                type="button"
                                onClick={() => setProfileMenuOpen((prev) => !prev)}
                                aria-expanded={profileMenuOpen}
                                aria-label="Open user menu"
                                className="flex items-center gap-2.5 p-1 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors active:scale-95"
                            >
                                <UserAvatar
                                    user={user}
                                    className="size-9 rounded-full ring-2 ring-primary/30"
                                />
                                <span className="text-sm font-bold text-gray-900 dark:text-white max-w-[120px] truncate">
                                    {user.user_metadata?.display_name || user.email?.split('@')[0]}
                                </span>
                                <DynamicLucideIcon
                                    name="expand_more"
                                    size={18}
                                    className={`text-gray-500 transition-transform duration-200 ${
                                        profileMenuOpen ? 'rotate-180' : ''
                                    }`}
                                />
                            </button>

                            {/* Dropdown Menu */}
                            {profileMenuOpen && (
                                <div className="absolute right-0 mt-2 w-56 rounded-2xl bg-white dark:bg-[#2d2d32] border border-gray-100 dark:border-gray-800 shadow-xl py-2 z-50 animate-in fade-in zoom-in-95 duration-150">
                                    <div className="px-4 py-2 border-b border-gray-100 dark:border-gray-800">
                                        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider">Signed in as</p>
                                        <p className="text-sm font-bold text-gray-900 dark:text-white truncate mt-0.5">{user.email}</p>
                                    </div>

                                    <div className="py-1">
                                        <Link
                                            href="/profile"
                                            className="flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                                        >
                                            <DynamicLucideIcon name="account_circle" size={18} className="text-gray-400" />
                                            <span>My Profile</span>
                                        </Link>
                                        <Link
                                            href="/dashboard/seller"
                                            className="flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                                        >
                                            <DynamicLucideIcon name="storefront" size={18} className="text-gray-400" />
                                            <span>Seller Hub</span>
                                        </Link>
                                        <Link
                                            href="/dashboard/orders"
                                            className="flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                                        >
                                            <DynamicLucideIcon name="shopping_bag" size={18} className="text-gray-400" />
                                            <span>My Orders</span>
                                        </Link>
                                        <Link
                                            href="/dashboard/wallet"
                                            className="flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                                        >
                                            <DynamicLucideIcon name="account_balance_wallet" size={18} className="text-gray-400" />
                                            <span>Wallet</span>
                                        </Link>
                                        <Link
                                            href="/dashboard/settings"
                                            className="flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                                        >
                                            <DynamicLucideIcon name="settings" size={18} className="text-gray-400" />
                                            <span>Settings</span>
                                        </Link>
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
                        <div className="flex items-center gap-2">
                            <Link
                                href="/login"
                                className="px-4 py-2 rounded-xl text-sm font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                            >
                                Sign In
                            </Link>
                            <Link
                                href="/signup"
                                className="px-4 py-2 rounded-xl bg-gray-900 text-white dark:bg-white dark:text-gray-900 text-sm font-bold shadow-sm hover:opacity-90 transition-opacity"
                            >
                                Get Started
                            </Link>
                        </div>
                    )}
                </div>
            </div>
        </header>
    );
}
