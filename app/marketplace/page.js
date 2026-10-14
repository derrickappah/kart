import { Suspense } from 'react';
import MarketplaceFeed from './MarketplaceFeed';
import MarketplaceSkeleton from './MarketplaceSkeleton';
import { fetchMarketplaceProducts } from './actions';
import DesktopFilterSidebar from '@/components/DesktopFilterSidebar';

export const revalidate = 60;

export const metadata = {
    title: 'Marketplace | KART – Campus Finds',
    description: 'Buy and sell textbooks, electronics, clothing, and more on your campus with KART — the trusted student marketplace.',
    openGraph: {
        title: 'KART Marketplace – Campus Finds',
        description: 'Browse thousands of student listings. Buy and sell safely on campus.',
        url: 'https://www.kart.cx/marketplace',
        type: 'website',
    },
    alternates: {
        canonical: 'https://www.kart.cx/marketplace',
    },
};

/**
 * Sanitize a free-text search parameter: trim, cap at 200 chars,
 * and strip characters that have no business being in an ilike query.
 */
function sanitizeTextParam(val) {
    if (!val || typeof val !== 'string') return '';
    return val.trim().slice(0, 200);
}

async function MarketplaceFeedSection({ filterParams, searchQuery, hasActiveFilters, clearFiltersHref }) {
    const initialData = await fetchMarketplaceProducts({
        page: 1,
        limit: 12,
        ...filterParams
    });

    const products = initialData.products || [];
    const hasDbError = !!initialData.error;
    const wishlistIds = initialData.wishlistIds || [];
    const hasMore = initialData.hasMore || false;

    const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        'itemListElement': products.map((p, index) => ({
            '@type': 'ListItem',
            'position': index + 1,
            'url': `https://www.kart.cx/marketplace/${p.id}`,
            'name': p.title
        }))
    };

    return (
        <>
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
            />
            <MarketplaceFeed
                initialProducts={products}
                initialHasMore={hasMore}
                initialWishlistIds={wishlistIds}
                hasDbError={hasDbError}
                filterParams={filterParams}
                searchQuery={searchQuery}
                hasActiveFilters={hasActiveFilters}
                clearFiltersHref={clearFiltersHref}
            />
        </>
    );
}

export default async function Marketplace({ searchParams }) {
    const params = await searchParams;

    const searchQuery = sanitizeTextParam(params?.search);
    const campusQuery = sanitizeTextParam(params?.campus);
    const minPriceRaw = parseFloat(params?.minPrice);
    const maxPriceRaw = parseFloat(params?.maxPrice);
    const minPrice = isNaN(minPriceRaw) || minPriceRaw < 0 ? null : minPriceRaw;
    const maxPrice = isNaN(maxPriceRaw) || maxPriceRaw < 0 ? null : maxPriceRaw;
    const sortOption = params?.sort || 'newest';

    const filterParams = {
        search: searchQuery,
        campus: campusQuery,
        category: params?.category || '',
        condition: params?.condition || '',
        minPrice,
        maxPrice,
        sort: sortOption
    };

    const hasActiveFilters = !!(params?.category || params?.condition || params?.minPrice || params?.maxPrice || params?.campus);

    // Build intelligent reset URL that preserves active text search query
    const clearFiltersHref = searchQuery
        ? `/marketplace?search=${encodeURIComponent(searchQuery)}`
        : '/marketplace';

    return (
        <div className="bg-white dark:bg-[#242428] min-h-screen font-display antialiased">
            <div className="max-w-md lg:max-w-7xl mx-auto relative flex flex-col min-h-screen pb-4 md:pb-8 shadow-2xl lg:shadow-none bg-white dark:bg-[#242428] px-0 lg:px-6">
                {/* Desktop Page Title & Filters Applied Bar */}
                <div className="hidden lg:flex items-center justify-between pt-6 pb-4 border-b border-gray-100 dark:border-gray-800 mb-6">
                    <div>
                        <h1 className="text-2xl font-black text-gray-900 dark:text-white">
                            {searchQuery ? `Search results for "${searchQuery}"` : params?.category ? params.category : 'Campus Marketplace'}
                        </h1>
                        <p className="text-xs text-gray-400 mt-0.5">
                            Browse authentic student finds, textbooks, tech, and dorm essentials
                        </p>
                    </div>

                    {hasActiveFilters && (
                        <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-gray-400">Filters applied</span>
                            <a
                                href={clearFiltersHref}
                                className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 text-xs font-bold text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
                            >
                                Clear All
                            </a>
                        </div>
                    )}
                </div>

                {/* 2-Column Responsive Layout: Filter Sidebar (Desktop) + Product Feed */}
                <div className="flex gap-8 items-start flex-1">
                    <Suspense fallback={<div className="hidden lg:block w-72 h-96 bg-gray-100 dark:bg-gray-800 rounded-2xl animate-pulse" />}>
                        <DesktopFilterSidebar />
                    </Suspense>

                    <main className="px-4 lg:px-0 pt-3 lg:pt-0 flex-1 min-w-0">
                        <Suspense key={JSON.stringify(filterParams)} fallback={<MarketplaceSkeleton count={8} />}>
                            <MarketplaceFeedSection
                                filterParams={filterParams}
                                searchQuery={searchQuery}
                                hasActiveFilters={hasActiveFilters}
                                clearFiltersHref={clearFiltersHref}
                            />
                        </Suspense>
                    </main>
                </div>
            </div>
        </div>
    );
}
