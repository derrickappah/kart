"use client";

import { usePathname } from 'next/navigation';
import useSWR from 'swr';
import { consumeSuppressSignOutRefresh, createClient, readUserIdFromAuthCookies } from '../utils/supabase/client';
import { syncSessionUserId } from '@/app/hooks/useSessionUserId';
import Navbar from './Navbar';
import MobileBottomNav from './MobileBottomNav';
import AppDeepLinkHandler from './AppDeepLinkHandler';
import PageTransition from './PageTransition';
import PullToRefresh from './PullToRefresh';
import FilterSidebar from './FilterSidebar';
import PushNotificationPrompt from './PushNotificationPrompt';
import { useRouter } from 'next/navigation';
import { Suspense, useEffect, useRef } from 'react';
import { getNormalizedPathname, isHomeRoute } from '@/utils/route';
import { clearAllUserCaches } from '@/lib/clientCache';
import InstantNavWarmer from './InstantNavWarmer';
import NavigationProgress from './NavigationProgress';

const supabase = createClient();

const userFetcher = async () => {
    try {
        // Local session read (no Auth network round trip) so the navbar paints
        // from the cached session immediately; onAuthStateChange keeps it fresh.
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user) return session.user;
        return null;
    } catch {
        return null;
    }
};

// Lightweight fetcher for maintenance mode — uses Redis + CDN cached /api/platform/settings
const maintenanceFetcher = async () => {
    try {
        const res = await fetch('/api/platform/settings');
        if (!res.ok) return false;
        const json = await res.json();
        const val = json?.settings?.maintenance_mode;
        return val === true || val === 'true';
    } catch {
        return false;
    }
};

// Lightweight fetcher for profile status & info — replaces the middleware DB query
const profileStatusFetcher = async ([key, userId]) => {
    if (!userId) return null;
    const { data } = await supabase
        .from('profiles')
        .select('banned, is_admin, avatar_url, display_name, username')
        .eq('id', userId)
        .single();
    return data;
};

export default function LayoutWrapper({ children }) {
    const rawPathname = usePathname();
    const pathname = getNormalizedPathname(rawPathname);
    const isHomePage = isHomeRoute(rawPathname);
    const router = useRouter();
    const { data: user, mutate } = useSWR('layout-user', userFetcher, {
        revalidateOnFocus: false,
        dedupingInterval: 15000,
    });
    const lastUserIdRef = useRef(user?.id ?? null);
    useEffect(() => {
        if (user !== undefined) {
            lastUserIdRef.current = user?.id ?? null;
        }
    }, [user]);

    // Self-heal client auth state after any server-side login/callback cookie change
    useEffect(() => {
        const cookieUid = readUserIdFromAuthCookies();
        if (cookieUid && cookieUid !== lastUserIdRef.current) {
            lastUserIdRef.current = cookieUid;
            syncSessionUserId(cookieUid);
            if (typeof document !== 'undefined') {
                document.documentElement.classList.add('has-session');
            }
            mutate();
        }
    }, [pathname, mutate]);

    // Maintenance mode check (cached, revalidates every 60s)
    const { data: isMaintenance } = useSWR('maintenance-mode', maintenanceFetcher, {
        revalidateOnFocus: false,
        dedupingInterval: 60000,
        fallbackData: false,
    });

    // Profile banned/admin check (only when user exists)
    const { data: profileStatus } = useSWR(
        user ? ['profile-status', user.id] : null,
        profileStatusFetcher,
        {
            revalidateOnFocus: false,
            dedupingInterval: 30000,
        }
    );

    useEffect(() => {
        const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
            const nextUserId = session?.user?.id ?? null;

            if (event === 'SIGNED_IN') {
                const accountChanged = Boolean(nextUserId) && nextUserId !== lastUserIdRef.current;
                lastUserIdRef.current = nextUserId;
                mutate(session?.user || null, false);
                // Only refresh server components when actually signing into a new session —
                // never on tab-resume session recovery, which otherwise wipes the Router Cache.
                if (accountChanged) {
                    setTimeout(() => {
                        router.refresh();
                    }, 100);
                }
            } else if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
                lastUserIdRef.current = nextUserId;
                mutate(session?.user || null, false);
            } else if (event === 'SIGNED_OUT') {
                lastUserIdRef.current = null;
                clearAllUserCaches();
                mutate(null, false);
                if (!consumeSuppressSignOutRefresh() && (typeof window === 'undefined' || window.location.pathname !== '/login')) {
                    router.refresh();
                }
            }
        });

        return () => {
            subscription.unsubscribe();
        };
    }, [mutate, router]);

    // Banned user redirect
    useEffect(() => {
        if (profileStatus?.banned && !pathname?.startsWith('/banned') && !pathname?.startsWith('/auth/')) {
            router.replace('/banned');
        }
    }, [profileStatus?.banned, pathname, router]);

    /**
     * Keep the pre-paint `has-session` hint honest. A stale/expired cookie would
     * otherwise leave the guest buttons hidden behind a placeholder forever.
     */
    useEffect(() => {
        if (user === undefined || typeof document === 'undefined') return;
        document.documentElement.classList.toggle('has-session', Boolean(user));
    }, [user]);

    // Maintenance mode redirect (skip for admins and exempt paths)
    useEffect(() => {
        const isExempt =
            pathname?.startsWith('/maintenance') ||
            pathname?.startsWith('/auth/') ||
            pathname?.startsWith('/login') ||
            pathname?.startsWith('/signup');

        if (isMaintenance && !profileStatus?.is_admin && !isExempt) {
            router.replace('/maintenance');
        } else if (!isMaintenance && pathname?.startsWith('/maintenance')) {
            router.replace('/');
        }
    }, [isMaintenance, profileStatus?.is_admin, pathname, router]);

    const handleRefresh = async () => {
        if (typeof window !== 'undefined') {
            window.location.reload();
        }
    };

    // Check if we are on a product details page
    const isProductPage = pathname?.startsWith('/marketplace/') && pathname !== '/marketplace/categories';
    const isMarketplacePage = pathname === '/marketplace';

    // List of paths that should hide global navigation components
    const isEditingPage = (pathname === '/login' ||
        pathname === '/signup' ||
        pathname === '/forgot-password' ||
        pathname === '/reset-password' ||
        pathname === '/maintenance' ||
        pathname?.includes('/create') ||
        pathname?.includes('/edit') ||
        pathname?.includes('/promote/') ||
        pathname?.includes('/withdraw') ||
        pathname?.includes('/buy') ||
        pathname?.includes('/review') ||
        pathname?.includes('/verify') ||
        pathname?.includes('/success') ||
        pathname?.startsWith('/dashboard/admin') ||
        (pathname?.startsWith('/dashboard/messages/') && pathname !== '/dashboard/messages') ||
        (pathname?.startsWith('/dashboard/seller/listings/') && pathname.split('/').length > 4)) &&
        !pathname?.includes('/profile/edit');

    const isMessagesDetailPage = pathname?.startsWith('/dashboard/messages/') && pathname !== '/dashboard/messages';
    const isMessagesPage = pathname === '/dashboard/messages';
    const hideChromeBelowLg = isEditingPage && !isMessagesDetailPage;

    // isHomePage is already defined above via isHomeRoute(rawPathname)
    const isDashboardShellPage = pathname === '/profile' ||
        pathname === '/dashboard/seller' ||
        pathname === '/dashboard/seller/listings' ||
        pathname === '/dashboard/seller/orders' ||
        pathname === '/dashboard/seller/promotions' ||
        pathname === '/dashboard/seller/analytics' ||
        pathname === '/dashboard/orders' ||
        pathname === '/dashboard/wallet' ||
        pathname === '/dashboard/settings';

    const paddingClass = isProductPage
        ? ""
        : isMessagesDetailPage
        ? "fixed inset-0 md:static md:pt-16 md:pb-[max(66px,calc(50px+env(safe-area-inset-bottom,0px)))] md:h-dvh md:overflow-hidden lg:pb-0 overflow-hidden"
        : isMessagesPage
        ? "fixed inset-x-0 top-0 bottom-0 md:static md:pt-16 md:h-dvh md:overflow-hidden pt-16 pb-[max(66px,calc(50px+env(safe-area-inset-bottom,0px)))] lg:pb-0 overflow-hidden"
        : (isMarketplacePage || isDashboardShellPage)
        ? "pt-16 pb-[66px] md:h-dvh md:overflow-hidden lg:pb-0"
        : isHomePage
        ? "pb-[66px] lg:pt-16 lg:pb-12"
        : (isEditingPage ? "lg:pt-16" : "pt-16 pb-[66px] lg:pb-12");

    const mainBg = isMessagesDetailPage
        ? "bg-[#f6f7f8] dark:bg-[#111d21] md:bg-white dark:md:bg-[#242428]"
        : "bg-white dark:bg-[#242428]";

    const isFullViewportPage = pathname === '/dashboard/settings/verify/id-capture' || pathname === '/dashboard/settings/verify/face-capture';

    if (isFullViewportPage) {
        return (
            <>
                <AppDeepLinkHandler />
                <InstantNavWarmer />
                {children}
            </>
        );
    }

    const currentUser = user ? {
        ...user,
        ...(profileStatus || {}),
        avatar_url: profileStatus?.avatar_url || user.user_metadata?.avatar_url || null,
        display_name: profileStatus?.display_name || user.user_metadata?.display_name || user.email?.split('@')[0],
    } : null;

    return (
        <>
            <AppDeepLinkHandler />
            <InstantNavWarmer />
            <NavigationProgress />
            <div className={hideChromeBelowLg ? "hidden lg:block" : isMessagesDetailPage ? "hidden md:block" : "block"}>
                <Navbar user={currentUser} profile={profileStatus} />
            </div>
            <main className={`overflow-x-clip ${mainBg} ${paddingClass}`}>
                <PullToRefresh onRefresh={handleRefresh} disabled={isEditingPage || isMessagesPage}>
                    <PageTransition>
                        {children}
                    </PageTransition>
                </PullToRefresh>
            </main>
            {!hideChromeBelowLg && <MobileBottomNav user={user} hideBelowMd={isMessagesDetailPage} />}
            <PushNotificationPrompt />
            <Suspense fallback={null}>
                <FilterSidebar />
            </Suspense>
        </>
    );
}
