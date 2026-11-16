'use client';

import { useState, useEffect, useRef } from 'react';
import { Loader2 } from 'lucide-react';

/**
 * Reusable Google Sign-In button supporting both standard web browsers
 * and Capacitor native apps (via in-app system browser + deep-link handoff).
 */
export default function GoogleSignInButton({
    next,
    referralCode,
    label = 'Continue with Google',
    disabled = false,
    onStart,
    onError,
}) {
    const [loading, setLoading] = useState(false);
    const browserListenerRef = useRef(null);

    useEffect(() => {
        return () => {
            browserListenerRef.current?.remove?.().catch(() => {});
        };
    }, []);

    async function handleGoogleSignIn() {
        if (loading || disabled) return;
        setLoading(true);
        onStart?.();

        try {
            const params = new URLSearchParams();
            if (next) params.set('next', next);
            if (referralCode) params.set('ref', referralCode);

            const { Capacitor } = await import('@capacitor/core');
            const isNative = Capacitor.isNativePlatform();

            if (isNative) {
                params.set('return_to_app', 'true');
                const authUrl = `${window.location.origin}/api/auth/google?${params.toString()}`;
                const { Browser } = await import('@capacitor/browser');

                browserListenerRef.current?.remove?.().catch(() => {});
                browserListenerRef.current = await Browser.addListener('browserFinished', () => {
                    setLoading(false);
                });

                await Browser.open({ url: authUrl });
            } else {
                const query = params.toString();
                window.location.assign(query ? `/api/auth/google?${query}` : '/api/auth/google');
            }
        } catch (err) {
            console.error('[GoogleSignInButton] Failed to initiate Google sign-in:', err);
            setLoading(false);
            onError?.('Could not start Google sign-in. Please try again.');
        }
    }

    return (
        <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={loading || disabled}
            className="w-full h-14 bg-white dark:bg-[#111d21] border border-[#d0e1e6] dark:border-gray-700 hover:border-[#1daddd] hover:bg-slate-50/70 dark:hover:bg-[#18282e] text-[#24282D] dark:text-white font-semibold rounded-xl transition-all active:scale-[0.98] shadow-sm text-base flex items-center justify-center gap-3 disabled:opacity-50 disabled:pointer-events-none"
        >
            {loading ? (
                <>
                    <Loader2 className="animate-spin h-5 w-5 text-[#1daddd]" />
                    <span>Connecting to Google...</span>
                </>
            ) : (
                <>
                    <svg className="size-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                            fill="#4285F4"
                        />
                        <path
                            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                            fill="#34A853"
                        />
                        <path
                            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                            fill="#FBBC05"
                        />
                        <path
                            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                            fill="#EA4335"
                        />
                    </svg>
                    <span>{label}</span>
                </>
            )}
        </button>
    );
}
