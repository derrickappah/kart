'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import EmptyStateIllustration from '@/components/EmptyStateIllustration';
import SearchBar from '@/components/SearchBar';
import { formatPrice } from '@/utils/formatters';
import { getAvatarUrl } from '@/utils/avatar';
import DashboardShellSkeleton from '@/components/dashboard/DashboardShellSkeleton';
import { useSessionUserId } from '@/app/hooks/useSessionUserId';
import { usePersistedSWR } from '@/lib/clientCache';
import { fetchWishlistBundle } from '@/lib/accountBundles';
import { useWishlistIds } from '@/app/hooks/useWishlistIds';

export default function WishlistClient({ initialItems }) {
    const router = useRouter();
    const supabase = createClient();
    const userId = useSessionUserId();
    const { setSaved } = useWishlistIds();
    const { data: fetchedItems, isBootstrapping, mutate: mutateWishlist } = usePersistedSWR(
        'wishlist-bundle',
        initialItems !== undefined ? null : userId,
        fetchWishlistBundle,
        { requireAuth: initialItems === undefined }
    );
    const resolvedInitial = initialItems !== undefined ? initialItems : (fetchedItems || []);
    const [items, setItems] = useState(resolvedInitial);
    const [prevInitialItems, setPrevInitialItems] = useState(resolvedInitial);
    const [searchQuery, setSearchQuery] = useState('');
    const [debouncedQuery, setDebouncedQuery] = useState('');
    const [isSearching, setIsSearching] = useState(false);

    useEffect(() => {
        const handleWishlistSearch = (e) => {
            const q = e.detail?.query ?? '';
            setSearchQuery(q);
        };
        window.addEventListener('kart:wishlist-search', handleWishlistSearch);
        return () => window.removeEventListener('kart:wishlist-search', handleWishlistSearch);
    }, []);

    useEffect(() => {
        if (!searchQuery.trim()) {
            setDebouncedQuery('');
            setIsSearching(false);
            return;
        }
        setIsSearching(true);
        const timer = setTimeout(() => {
            setDebouncedQuery(searchQuery);
            setIsSearching(false);
        }, 250);
        return () => clearTimeout(timer);
    }, [searchQuery]);

    if (resolvedInitial !== prevInitialItems) {
        setPrevInitialItems(resolvedInitial);
        setItems(resolvedInitial || []);
    }

    // Safely extract the primary image
    const getPrimaryImage = (product) => {
        if (!product) return null;
        try {
            if (typeof product.images === 'string') {
                const parsed = JSON.parse(product.images);
                if (Array.isArray(parsed) && parsed.length > 0) return parsed[0];
            }
            if (Array.isArray(product.images) && product.images.length > 0) return product.images[0];
        } catch (e) {}
        return product.image_url;
    };

    const removeFromWishlist = async (wishlistItemId) => {
        const targetItem = items.find((item) => item.id === wishlistItemId);
        const { error } = await supabase
            .from('wishlist')
            .delete()
            .eq('id', wishlistItemId);

        if (!error) {
            const nextItems = items.filter(item => item.id !== wishlistItemId);
            setItems(nextItems);
            if (targetItem?.product_id) setSaved(targetItem.product_id, false);
            mutateWishlist(nextItems, false);
        }
    };

    const filteredItems = items.filter((item) => {
        const product = item.product;
        if (!product) return false;
        if (!debouncedQuery.trim()) return true;

        const query = debouncedQuery.toLowerCase().trim();
        const titleMatch = product.title?.toLowerCase().includes(query);
        const descMatch = product.description?.toLowerCase().includes(query);
        const categoryMatch = product.category?.toLowerCase().includes(query);
        const campusMatch = product.campus?.toLowerCase().includes(query);
        const priceMatch = product.price?.toString().includes(query);
        const sellerMatch = product.seller?.display_name?.toLowerCase().includes(query);

        return titleMatch || descMatch || categoryMatch || campusMatch || priceMatch || sellerMatch;
    });

    if (initialItems === undefined && (isBootstrapping || userId === null)) {
        return (
            <div className="bg-white dark:bg-[#242428] font-display antialiased min-h-[calc(100dvh-130px)] lg:min-h-[calc(100dvh-112px)]">
                <div className="relative flex w-full flex-col max-w-6xl mx-auto">
                    <DashboardShellSkeleton rows={4} />
                </div>
            </div>
        );
    }

    return (
        <div className={`bg-white dark:bg-[#242428] font-display antialiased flex flex-col transition-colors duration-200 ${!isSearching && filteredItems.length === 0 ? 'h-[calc(100dvh-130px)] lg:h-[calc(100dvh-112px)] overflow-hidden overscroll-none' : 'min-h-[calc(100dvh-130px)] lg:min-h-[calc(100dvh-112px)]'}`}>
            <div className="relative flex flex-1 w-full flex-col max-w-6xl mx-auto bg-white dark:bg-[#242428]">

                {/* Sticky Header with Home SearchBar */}
                <header className="hidden lg:block sticky top-16 z-40 bg-white/95 dark:bg-[#242428]/95 backdrop-blur-md px-4 py-3 border-b border-gray-100/50 dark:border-gray-800/30">
                    <SearchBar
                        placeholder="Search saved items"
                        showFilter={true}
                        hideFilter={true}
                        value={searchQuery}
                        onChange={setSearchQuery}
                        isSearching={isSearching}
                        leftContent={
                            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-2">
                                Saved Items
                            </h3>
                        }
                    />
                </header>

                {/* Main Content */}
                <main className={`flex-1 flex flex-col p-4 sm:px-6 space-y-4 ${filteredItems.length > 0 ? 'pb-32' : 'pb-4'}`}>
                    {/* Active search filter feedback */}
                    {debouncedQuery.trim() && !isSearching && (
                        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 px-1">
                            <span>
                                Found <strong className="text-slate-800 dark:text-slate-200">{filteredItems.length}</strong> {filteredItems.length === 1 ? 'item' : 'items'}
                            </span>
                            <button
                                onClick={() => {
                                    setSearchQuery('');
                                    setDebouncedQuery('');
                                }}
                                className="text-primary font-bold hover:underline"
                            >
                                Clear
                            </button>
                        </div>
                    )}

                    {isSearching ? (
                        <div className="flex flex-col items-center justify-center flex-1 py-28 min-h-[300px]" role="status" aria-label="Searching saved items">
                            <div className="size-10 border-3 border-primary border-t-transparent rounded-full animate-spin" />
                            <span className="sr-only">Searching saved items</span>
                        </div>
                    ) : filteredItems.length > 0 ? (
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 md:gap-5">
                            {filteredItems.map((item) => {
                                const product = item.product;
                                if (!product) return null;

                                const seller = product.seller;
                                const originalPrice = product.original_price || parseFloat(product.price) * 1.1;
                                const hasPriceDrop = originalPrice > product.price;

                                return (
                                    <div key={item.id} className="group relative flex flex-col bg-white dark:bg-[#1e292b] rounded-2xl overflow-hidden shadow-soft border border-transparent dark:border-white/5 transition-all duration-300">
                                        <div className="relative aspect-[4/5]">
                                            <Link href={`/marketplace/${product.id}`}>
                                                <div className={`w-full h-full relative ${product.status === 'Sold' ? 'grayscale opacity-60' : ''}`}>
                                                    {getPrimaryImage(product) ? (
                                                        <Image
                                                            src={getPrimaryImage(product)}
                                                            alt={product.title}
                                                            fill
                                                            className="object-cover transition-transform duration-500 group-hover:scale-110"
                                                        />
                                                    ) : (
                                                        <div className="w-full h-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-300 dark:text-slate-600">
                                                        <DynamicLucideIcon name="image" className="text-3xl" />
                                                        </div>
                                                    )}
                                                </div>
                                            </Link>

                                            {/* Heart Button */}
                                            <button
                                                onClick={() => removeFromWishlist(item.id)}
                                                className="absolute top-2 right-2 size-9 bg-white/90 dark:bg-black/50 backdrop-blur-md rounded-full shadow-sm flex items-center justify-center hover:scale-110 transition-all active:scale-95 text-primary"
                                            >
                                                <DynamicLucideIcon name="favorite" className="text-[20px]" fill="currentColor" />
                                            </button>

                                            {product.status === 'Sold' && (
                                                <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
                                                    <span className="bg-slate-900/80 text-white dark:bg-white/90 dark:text-slate-900 px-3 py-1 text-[10px] font-bold rounded-lg uppercase tracking-widest backdrop-blur-sm border border-white/20">Sold Out</span>
                                                </div>
                                            )}

                                            {hasPriceDrop && product.status !== 'Sold' && (
                                                <div className="absolute bottom-2 left-2 bg-[#ff7b5c] text-white text-[10px] font-bold px-2 py-1 rounded-lg shadow-lg shadow-[#ff7b5c]/30 flex items-center gap-1 ring-1 ring-white/20">
                                                    <DynamicLucideIcon name="trending_down" className="text-[12px]" />
                                                    <span>Price Drop</span>
                                                </div>
                                            )}
                                        </div>

                                        <div className="p-3 flex flex-col flex-1 justify-between gap-3">
                                            <div>
                                                <Link href={`/marketplace/${product.id}`}>
                                                    <h3 className="text-sm font-bold leading-tight text-slate-900 dark:text-white line-clamp-2 mb-1">
                                                        {product.title}
                                                    </h3>
                                                </Link>
                                                <div className="flex items-center gap-2">
                                                    <span className="text-base font-bold text-primary">₵{formatPrice(product.price)}</span>
                                                    {hasPriceDrop && (
                                                        <span className="text-[10px] text-slate-400 font-medium line-through">₵{formatPrice(originalPrice)}</span>
                                                    )}
                                                </div>
                                            </div>

                                            <div className="space-y-3">
                                                {seller && (
                                                    <div className="flex items-center gap-2">
                                                        <div className="relative size-5 rounded-full bg-primary/10 flex items-center justify-center text-primary text-[8px] font-bold ring-1 ring-primary/20 overflow-hidden">
                                                            <img src={getAvatarUrl(seller)} alt={seller.display_name} className="w-full h-full object-cover" />
                                                        </div>
                                                        <span className="text-[10px] text-slate-400 font-medium truncate">
                                                            {seller.display_name}
                                                        </span>
                                                    </div>
                                                )}

                                                {product.status !== 'Sold' && (
                                                    <Link
                                                        href={`/dashboard/messages/new?seller=${product.seller_id}`}
                                                        className="w-full h-9 bg-primary/10 hover:bg-primary/20 text-primary rounded-xl text-[11px] font-bold transition-all active:scale-[0.98] flex items-center justify-center gap-1.5"
                                                    >
                                                        <DynamicLucideIcon name="chat_bubble" className="text-[16px]" />
                                                        <span>Chat</span>
                                                    </Link>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    ) : debouncedQuery.trim() ? (
                        <div className="flex-1 flex flex-col items-center justify-center text-center py-4 text-slate-400 dark:text-slate-600">
                            <EmptyStateIllustration name="search" size="md" className="mb-4" />
                            <p className="font-bold text-lg text-slate-900 dark:text-white mb-1">No matching saved items</p>
                            <p className="text-sm mb-6 text-center text-slate-500 dark:text-slate-400">
                                No items in your wishlist match &quot;{debouncedQuery}&quot;
                            </p>
                            <button
                                onClick={() => {
                                    setSearchQuery('');
                                    setDebouncedQuery('');
                                }}
                                className="h-11 flex items-center justify-center px-6 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-sm hover:bg-slate-200 dark:hover:bg-slate-700 transition-all active:scale-[0.98]"
                            >
                                Clear Search
                            </button>
                        </div>
                    ) : (
                        <div className="flex-1 flex flex-col items-center justify-center text-center py-4 text-slate-400 dark:text-slate-600">
                            <EmptyStateIllustration name="wishlist" size="lg" className="mb-4" priority />
                            <p className="font-bold text-lg text-slate-900 dark:text-white mb-1">Your wishlist is empty</p>
                            <p className="text-sm mb-6">Explore the marketplace for items you love.</p>
                            <Link href="/marketplace" className="h-12 flex items-center justify-center px-8 rounded-xl bg-primary text-white font-bold text-sm shadow-lg shadow-primary/20 hover:bg-primary-dark transition-all active:scale-[0.98]">
                                Explore Items
                            </Link>
                        </div>
                    )}

                    {filteredItems.length > 0 && (
                        <div className="py-12 flex items-center justify-center">
                            <div className="h-px bg-slate-100 dark:bg-white/5 flex-1"></div>
                            <p className="px-4 text-[10px] text-slate-400 dark:text-slate-600 font-bold uppercase tracking-wider">End of list</p>
                            <div className="h-px bg-slate-100 dark:bg-white/5 flex-1"></div>
                        </div>
                    )}
                </main>
            </div>
        </div>
    );
}
