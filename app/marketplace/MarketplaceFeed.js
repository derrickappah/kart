'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import useSWR from 'swr';
import Link from 'next/link';
import InstantLink from '@/components/InstantLink';
import Image from 'next/image';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import EmptyStateIllustration from '@/components/EmptyStateIllustration';
import WishlistButton from '@/components/WishlistButton';
import AdTracker from '@/components/AdTracker';
import MarketplaceSkeleton from './MarketplaceSkeleton';
import { toSentenceCase, formatPrice } from '@/utils/formatters';
import { getOptimizedImageUrl } from '@/utils/mediaUtils';
import {
    readFeedViewState,
    readPublicCache,
    saveFeedViewState,
    writePublicCache,
} from '@/lib/clientCache';

function sanitizeTextParam(val) {
    if (!val || typeof val !== 'string') return '';
    return val.trim().slice(0, 200);
}

export function buildMarketplaceApiUrl(filterParams, page = 1, limit = 12, cursor = null) {
    const sp = new URLSearchParams();
    if (cursor) {
        sp.set('cursor', cursor);
    } else {
        sp.set('page', String(page));
    }
    sp.set('limit', String(limit));
    if (filterParams.search) sp.set('search', filterParams.search);
    if (filterParams.campus) sp.set('campus', filterParams.campus);
    if (filterParams.category) sp.set('category', filterParams.category);
    if (filterParams.condition) sp.set('condition', filterParams.condition);
    if (filterParams.minPrice !== null && filterParams.minPrice !== undefined) {
        sp.set('minPrice', String(filterParams.minPrice));
    }
    if (filterParams.maxPrice !== null && filterParams.maxPrice !== undefined) {
        sp.set('maxPrice', String(filterParams.maxPrice));
    }
    sp.set('sort', filterParams.sort || 'newest');
    return `/api/marketplace/products?${sp.toString()}`;
}

export const marketplaceFeedFetcher = async (url) => {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) {
        throw new Error('Failed to retrieve listings');
    }
    return res.json();
};

export default function MarketplaceFeed({
    initialProducts = [],
    initialHasMore = false,
    hasDbError = false,
}) {
    const searchParams = useSearchParams();

    const searchQuery = sanitizeTextParam(searchParams.get('search'));
    const campusQuery = sanitizeTextParam(searchParams.get('campus'));
    const categoryParam = searchParams.get('category') || '';
    const conditionParam = searchParams.get('condition') || '';
    const minPriceRaw = parseFloat(searchParams.get('minPrice'));
    const maxPriceRaw = parseFloat(searchParams.get('maxPrice'));
    const minPrice = isNaN(minPriceRaw) || minPriceRaw < 0 ? null : minPriceRaw;
    const maxPrice = isNaN(maxPriceRaw) || maxPriceRaw < 0 ? null : maxPriceRaw;
    const sortOption = searchParams.get('sort') || 'newest';

    const filterParams = useMemo(
        () => ({
            search: searchQuery,
            campus: campusQuery,
            category: categoryParam,
            condition: conditionParam,
            minPrice,
            maxPrice,
            sort: sortOption,
        }),
        [searchQuery, campusQuery, categoryParam, conditionParam, minPrice, maxPrice, sortOption]
    );

    const hasActiveFilters = Boolean(
        categoryParam || conditionParam || minPrice !== null || maxPrice !== null || campusQuery
    );
    const isDefaultFeed = !hasActiveFilters && !searchQuery && sortOption === 'newest';
    const clearFiltersHref = searchQuery
        ? `/marketplace?search=${encodeURIComponent(searchQuery)}`
        : '/marketplace';

    const swrUrl = useMemo(() => buildMarketplaceApiUrl(filterParams, 1, 12), [filterParams]);

    const cachedFeed = useMemo(() => {
        if (isDefaultFeed && !hasDbError && initialProducts.length > 0) {
            return { products: initialProducts, hasMore: initialHasMore, error: null };
        }
        return readPublicCache(swrUrl);
    }, [isDefaultFeed, hasDbError, initialProducts, initialHasMore, swrUrl]);

    const { data: pageOneData, error: swrError, isLoading } = useSWR(
        swrUrl,
        marketplaceFeedFetcher,
        {
            fallbackData: cachedFeed,
            revalidateOnMount: !(isDefaultFeed && !hasDbError && initialProducts.length > 0),
            revalidateOnFocus: false,
            dedupingInterval: 30_000,
            onSuccess: (data) => {
                if (data && !data.error && Array.isArray(data.products)) {
                    writePublicCache(swrUrl, data);
                }
            },
        }
    );

    // Extra pages loaded via infinite scroll, restored seamlessly on Back navigation
    const [extraPagesState, setExtraPagesState] = useState(() => {
        const saved = readFeedViewState(swrUrl);
        if (saved && Array.isArray(saved.products) && saved.products.length > 0) {
            return {
                key: swrUrl,
                products: saved.products,
                page: saved.page || 1,
                nextCursor: saved.nextCursor ?? null,
                hasMore: saved.hasMore,
            };
        }
        return {
            key: swrUrl,
            products: [],
            page: 1,
            nextCursor: undefined,
            hasMore: undefined,
        };
    });
    const [isLoadingMore, setIsLoadingMore] = useState(false);
    const [loadError, setLoadError] = useState(null);

    const observerRef = useRef(null);
    const isFetchingRef = useRef(false);

    useEffect(() => {
        setLoadError(null);
        setIsLoadingMore(false);
        isFetchingRef.current = false;

        const saved = readFeedViewState(swrUrl);
        if (saved?.scrollY && saved.scrollY > 40 && typeof window !== 'undefined') {
            requestAnimationFrame(() => {
                window.scrollTo({ top: saved.scrollY, behavior: 'instant' });
            });
        }
    }, [swrUrl]);

    const activeExtra = extraPagesState.key === swrUrl
        ? extraPagesState
        : { key: swrUrl, products: [], page: 1, nextCursor: undefined, hasMore: undefined };

    const baseProducts = pageOneData?.products || (isDefaultFeed ? initialProducts : []);
    const baseHasMore = pageOneData?.hasMore ?? (isDefaultFeed ? initialHasMore : false);
    const hasMore = activeExtra.hasMore !== undefined ? activeExtra.hasMore : baseHasMore;
    const currentPage = activeExtra.page;
    const currentCursor = activeExtra.nextCursor !== undefined
        ? activeExtra.nextCursor
        : (pageOneData?.nextCursor ?? null);

    const products = useMemo(() => {
        if (activeExtra.products.length === 0) return baseProducts;
        const seen = new Set(baseProducts.map((p) => p.id));
        const dedupedExtra = activeExtra.products.filter((p) => !seen.has(p.id));
        return [...baseProducts, ...dedupedExtra];
    }, [baseProducts, activeExtra.products]);

    const loadMoreProducts = useCallback(async () => {
        if (!hasMore || isLoadingMore || isFetchingRef.current) return;

        isFetchingRef.current = true;
        setIsLoadingMore(true);
        setLoadError(null);

        const nextPage = currentPage + 1;
        const targetKey = swrUrl;

        try {
            const url = buildMarketplaceApiUrl(filterParams, nextPage, 12, currentCursor);
            const res = await marketplaceFeedFetcher(url);

            if (res.error) {
                setLoadError(res.error);
                return;
            }

            setExtraPagesState((prev) => {
                const prevProducts = prev.key === targetKey ? prev.products : [];
                const existingIds = new Set(prevProducts.map((p) => p.id));
                const newItems = (res.products || []).filter((p) => !existingIds.has(p.id));
                const nextState = {
                    key: targetKey,
                    products: [...prevProducts, ...newItems],
                    page: nextPage,
                    nextCursor: res.nextCursor ?? null,
                    hasMore: Boolean(res.hasMore),
                };
                saveFeedViewState(targetKey, {
                    products: nextState.products,
                    page: nextState.page,
                    nextCursor: nextState.nextCursor,
                    hasMore: nextState.hasMore,
                    scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
                });
                return nextState;
            });
        } catch (err) {
            console.error('Failed to load more products:', err);
            setLoadError('Failed to load more listings. Please try again.');
        } finally {
            setIsLoadingMore(false);
            isFetchingRef.current = false;
        }
    }, [hasMore, isLoadingMore, currentPage, currentCursor, swrUrl, filterParams]);

    // IntersectionObserver to trigger infinite scroll
    useEffect(() => {
        if (!hasMore || isLoadingMore || loadError) return;

        const sentinel = observerRef.current;
        if (!sentinel) return;

        const observer = new IntersectionObserver(
            (entries) => {
                if (entries[0]?.isIntersecting) {
                    loadMoreProducts();
                }
            },
            {
                root: null,
                rootMargin: '300px',
                threshold: 0.05,
            }
        );

        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [hasMore, isLoadingMore, loadError, loadMoreProducts]);

    // Filtered query loading (no cached response yet)
    if (!pageOneData && isLoading) {
        return <MarketplaceSkeleton count={10} />;
    }

    if ((hasDbError && !pageOneData) || swrError || pageOneData?.error) {
        return (
            <div className="col-span-2 py-16 px-6 text-center flex flex-col items-center justify-center bg-red-50 dark:bg-red-950/20 border border-red-100 dark:border-red-900/30 rounded-3xl text-red-500">
                <DynamicLucideIcon name="report" className="text-4xl mb-3 opacity-80" aria-hidden="true" />
                <p className="font-bold text-red-900 dark:text-red-300">
                    Failed to retrieve listings
                </p>
                <p className="text-xs text-red-600 dark:text-red-400 mt-1 max-w-xs mx-auto">
                    There was an issue communicating with the database. Please try again.
                </p>
                <Link
                    href="/marketplace"
                    className="mt-4 px-5 py-2.5 bg-red-600 hover:bg-red-750 text-white rounded-2xl text-xs font-bold shadow-md shadow-red-500/20 transition-all active:scale-[0.98]"
                >
                    Retry Connection
                </Link>
            </div>
        );
    }

    if (!products || products.length === 0) {
        return (
            <div className="flex-1 w-full col-span-full py-4 text-center flex flex-col items-center justify-center text-gray-500">
                <EmptyStateIllustration name="search" size="lg" className="mb-4" priority />
                <p className="font-semibold text-gray-700 dark:text-gray-300">
                    {searchQuery
                        ? `No results for "${searchQuery}"`
                        : hasActiveFilters
                            ? 'No items match your filters'
                            : 'No items available right now'}
                </p>
                <p className="text-sm text-gray-400 mt-1">
                    {searchQuery || hasActiveFilters
                        ? 'Try adjusting your search or filters'
                        : 'Check back soon — listings are added daily'}
                </p>
                {(searchQuery || hasActiveFilters) && (
                    <InstantLink
                        href={clearFiltersHref}
                        className="mt-4 text-primary font-bold text-sm hover:underline"
                    >
                        Clear all filters
                    </InstantLink>
                )}
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-6 w-full pb-4 md:pb-8 lg:pb-0">
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4 md:gap-5 pb-2">
                {products.map((p) => {
                    const cardContent = (
                        <InstantLink
                            href={`/marketplace/${p.id}`}
                            productPreview={p}
                            warmInViewport={true}
                            onClick={() => {
                                saveFeedViewState(swrUrl, {
                                    products: activeExtra.products,
                                    page: activeExtra.page,
                                    nextCursor: activeExtra.nextCursor,
                                    hasMore: activeExtra.hasMore,
                                    scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
                                });
                            }}
                            className="group flex flex-col gap-2 relative h-full w-full"
                            aria-label={`${toSentenceCase(p.title)} — ₵ ${formatPrice(p.price)}`}
                        >
                            <div className="relative w-full aspect-[4/5] rounded-xl overflow-hidden bg-gray-100 dark:bg-[#2f2f35]">
                                <Image
                                    src={getOptimizedImageUrl(p.images?.[0] || p.image_url || '/placeholder.png', 'card')}
                                    alt={toSentenceCase(p.title)}
                                    fill
                                    sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 280px"
                                    className="object-cover transition-transform duration-500 group-hover:scale-105"
                                />
                                <WishlistButton productId={p.id} />
                                {p.condition && (
                                    <div className="absolute bottom-2 left-2 px-2 py-1 bg-black/60 backdrop-blur-md rounded text-[10px] font-bold text-white uppercase tracking-wider">
                                        {p.condition}
                                    </div>
                                )}
                            </div>
                            <div className="flex flex-col gap-0.5 px-1">
                                <h3 className="text-sm font-bold text-gray-900 dark:text-white line-clamp-2 leading-snug">
                                    {toSentenceCase(p.title)}
                                </h3>
                                <p className="text-primary text-base font-extrabold">
                                    ₵ {formatPrice(p.price)}
                                </p>
                                <div className="flex items-center gap-1 text-gray-400">
                                    <DynamicLucideIcon name="location_on" size={14} className="text-[14px]" aria-hidden="true" />
                                    <p className="text-[10px] font-bold truncate uppercase">
                                        {p.campus || 'On Campus'}
                                    </p>
                                </div>
                            </div>
                        </InstantLink>
                    );

                    return p.advertisement_id ? (
                        <AdTracker key={p.id} advertisementId={p.advertisement_id}>
                            {cardContent}
                        </AdTracker>
                    ) : (
                        <div key={p.id} className="contents">
                            {cardContent}
                        </div>
                    );
                })}

                {/* Skeletons while loading more items */}
                {isLoadingMore && (
                    <>
                        {Array.from({ length: 4 }).map((_, i) => (
                            <div key={`skeleton-${i}`} className="flex flex-col gap-2">
                                <div className="w-full aspect-[4/5] bg-gray-100 dark:bg-[#2f2f35] rounded-xl shimmer" />
                                <div className="h-3.5 w-3/4 bg-gray-100 dark:bg-[#2f2f35] rounded mt-1 shimmer" />
                                <div className="h-4 w-1/2 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                                <div className="h-3 w-1/3 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                            </div>
                        ))}
                    </>
                )}
            </div>

            {/* Error state with retry option */}
            {loadError && (
                <div className="py-4 text-center flex flex-col items-center justify-center gap-2">
                    <p className="text-xs text-red-500 font-semibold">{loadError}</p>
                    <button
                        type="button"
                        onClick={loadMoreProducts}
                        className="px-4 py-2 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-xl text-xs font-bold transition-all active:scale-95"
                    >
                        Try Again
                    </button>
                </div>
            )}

            {/* End of results indicator */}
            {!hasMore && products.length > 0 && !isLoadingMore && (
                <div className="py-8 text-center flex flex-col items-center justify-center">
                    <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-gray-100/80 dark:bg-gray-800/80 text-gray-500 dark:text-gray-400 text-xs font-medium">
                        <DynamicLucideIcon name="check_circle" size={14} className="text-gray-400" />
                        <span>You&apos;ve viewed all matching items</span>
                    </div>
                </div>
            )}

            {/* Sentinel element for intersection observer */}
            {hasMore && !loadError && (
                <div ref={observerRef} className="h-10 w-full pointer-events-none" aria-hidden="true" />
            )}
        </div>
    );
}
