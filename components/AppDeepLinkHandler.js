'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Handles Capacitor native deep links (custom scheme + verified HTTPS App Links)
 * and Android hardware back-button navigation inside the WebView.
 */
export default function AppDeepLinkHandler() {
    const router = useRouter();

    useEffect(() => {
        let cancelled = false;
        let appUrlOpenHandle = null;
        let backButtonHandle = null;

        const navigateFromAuthTokens = (url) => {
            let refreshToken = '';
            let nextPath = '';
            try {
                const urlObj = new URL(url.replace(/^[a-zA-Z0-9.-]+:\/\/?/, 'http://localhost/'));
                refreshToken = urlObj.searchParams.get('refresh_token') || '';
                nextPath = urlObj.searchParams.get('next') || '';
            } catch {
                const match = url.match(/[?&]refresh_token=([^&#]+)/);
                if (match) refreshToken = decodeURIComponent(match[1]);
            }

            if (refreshToken) {
                const params = new URLSearchParams({ refresh_token: refreshToken });
                if (nextPath) params.set('next', nextPath);
                router.push(`/auth/success?${params.toString()}`);
            } else {
                console.warn('[AppDeepLinkHandler] No refresh token found in auth-tokens URL');
            }
        };

        const setupNativeHandlers = async () => {
            const { Capacitor } = await import('@capacitor/core');
            if (!Capacitor.isNativePlatform() || cancelled) return;

            const { App } = await import('@capacitor/app');
            const { Browser } = await import('@capacitor/browser');

            const handleAppUrlOpen = async (event) => {
                const url = event?.url;
                if (!url) return;

                try {
                    await Browser.close();
                } catch {
                    // Ignore if in-app browser is not open
                }

                // 1. Custom scheme: kart-app://checkout-success?...
                if (url.startsWith('kart-app://checkout-success')) {
                    const urlObj = new URL(url.replace('kart-app://', 'http://localhost/'));
                    const orderId = urlObj.searchParams.get('orderId');
                    const subscriptionId = urlObj.searchParams.get('subscriptionId');
                    const adId = urlObj.searchParams.get('adId');
                    const queryParams = urlObj.search;

                    if (orderId) {
                        router.push(`/dashboard/orders/${orderId}${queryParams}`);
                    } else if (subscriptionId) {
                        router.push(`/subscriptions/success${queryParams}`);
                    } else if (adId) {
                        router.push(`/dashboard/seller/listings/promote/success${queryParams}`);
                    }
                    return;
                }

                // 2. Custom scheme: kart-app://auth-tokens?refresh_token=...
                if (url.includes('auth-tokens')) {
                    navigateFromAuthTokens(url);
                    return;
                }

                // 3. Verified HTTPS App Links: https://www.kart.cx/... or https://kart.cx/...
                try {
                    const parsed = new URL(url);
                    if (
                        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
                        (parsed.hostname === 'www.kart.cx' || parsed.hostname === 'kart.cx')
                    ) {
                        const target = `${parsed.pathname}${parsed.search}${parsed.hash}` || '/';
                        router.push(target);
                    }
                } catch {
                    // Ignore malformed URLs
                }
            };

            appUrlOpenHandle = await App.addListener('appUrlOpen', handleAppUrlOpen);
            if (cancelled) {
                appUrlOpenHandle.remove().catch(() => {});
                return;
            }

            // Navigate WebView history on Android hardware back button instead of exiting immediately
            backButtonHandle = await App.addListener('backButton', ({ canGoBack }) => {
                if (canGoBack) {
                    window.history.back();
                } else {
                    App.exitApp();
                }
            });
            if (cancelled) {
                backButtonHandle.remove().catch(() => {});
                return;
            }

            const launchData = await App.getLaunchUrl();
            if (!cancelled && launchData?.url) {
                handleAppUrlOpen(launchData);
            }
        };

        setupNativeHandlers();

        return () => {
            cancelled = true;
            appUrlOpenHandle?.remove?.().catch(() => {});
            backButtonHandle?.remove?.().catch(() => {});
        };
    }, [router]);

    return null;
}
