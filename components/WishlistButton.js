'use client';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import { useWishlistIds } from '@/app/hooks/useWishlistIds';

/**
 * WishlistButton — toggles a product in/out of the current user's wishlist.
 *
 * The Supabase client is created inside the component (not at module level)
 * to prevent cross-user data leakage in SSR scenarios and avoid stale sessions.
 *
 * Saved state comes from a shared client store, so product grids can be
 * rendered from a public/CDN-cached page without a per-request auth lookup.
 * `initialIsSaved` is still honoured when a parent already knows the answer.
 */
export default function WishlistButton({ productId, initialIsSaved }) {
    const { ids, setSaved } = useWishlistIds();
    const [fallbackSaved, setFallbackSaved] = useState(Boolean(initialIsSaved));
    const [loading, setLoading] = useState(false);
    const router = useRouter();

    // The shared store is authoritative once it has produced a value.
    const isSaved = ids.length > 0
        ? ids.includes(productId)
        : Boolean(initialIsSaved ?? fallbackSaved);

    const handleToggle = async (e) => {
        // CRITICAL: Prevent navigation to the product detail page
        e.preventDefault();
        e.stopPropagation();

        if (loading) return;

        // Read the session from the cookie-backed auth store (local, no network
        // round trip) — the token itself is refreshed by middleware.
        const supabase = createClient();
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.user) {
            router.push('/login');
            return;
        }

        setLoading(true);
        // Optimistic UI
        const previousState = isSaved;
        setFallbackSaved(!previousState);
        setSaved(productId, !previousState);

        try {
            const apiEndpoint = previousState ? '/api/wishlist/remove' : '/api/wishlist/add';
            const response = await fetch(apiEndpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ productId }),
            });

            if (!response.ok) {
                throw new Error('Failed to update wishlist');
            }
        } catch (error) {
            console.error('Wishlist error:', error);
            // Revert on error
            setFallbackSaved(previousState);
            setSaved(productId, previousState);
        } finally {
            setLoading(false);
        }
    };

    return (
        <button
            onClick={handleToggle}
            type="button"
            aria-label={isSaved ? 'Remove from wishlist' : 'Save to wishlist'}
            aria-pressed={isSaved}
            disabled={loading}
            className="absolute top-2 right-2 h-9 w-9 bg-white/80 dark:bg-black/40 backdrop-blur-sm rounded-full flex items-center justify-center text-gray-600 dark:text-white hover:text-red-500 hover:bg-white transition-all active:scale-90 z-20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50"
        >
            <DynamicLucideIcon
                name="favorite"
                size={20}
                style={{ fontVariationSettings: isSaved ? "'FILL' 1" : "'FILL' 0" }}
                className={`text-[20px] ${isSaved ? 'text-red-500' : ''}`}
                aria-hidden="true"
            />
        </button>
    );
}
