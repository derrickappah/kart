import { Suspense } from 'react';
import MarketplaceFeed from './MarketplaceFeed';
import MarketplaceSkeleton from './MarketplaceSkeleton';
import { getMarketplaceProducts } from '@/lib/marketplaceFeed';
import DesktopFilterSidebar from '@/components/DesktopFilterSidebar';

/**
 * Static / ISR-cached marketplace page (revalidates every 60s).
 *
 * Previously reading `searchParams` and `cookies()` opted the entire route out
 * of static caching, forcing a fresh server & DB render on every visit. Now
 * the default Shop feed is prerendered at the edge and prefetched immediately,
 * while URL filters/search hydrate cleanly via SWR + `/api/marketplace/products`.
 */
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

export default async function Marketplace() {
    const initialData = await getMarketplaceProducts({
        page: 1,
        limit: 12,
        sort: 'newest',
    });

    const products = initialData.products || [];
    const hasDbError = !!initialData.error;
    const hasMore = initialData.hasMore || false;

    const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        itemListElement: products.map((p, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            url: `https://www.kart.cx/marketplace/${p.id}`,
            name: p.title,
        })),
    };

    return (
        <div className="bg-white dark:bg-[#242428] min-h-[calc(100dvh-130px)] lg:min-h-0 lg:h-full font-display antialiased flex flex-col">
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
            />
            <div className="w-full max-w-md lg:max-w-none mx-auto lg:mx-0 relative flex flex-1 flex-col min-h-0 lg:h-full shadow-2xl lg:shadow-none bg-white dark:bg-[#242428] px-0">
                {/* 2-Column Responsive Layout: Edge-to-Edge Filter Sidebar (Desktop) + Product Feed */}
                <div className="flex flex-1 min-h-0 lg:h-full lg:overflow-hidden">
                    <Suspense
                        fallback={
                            <div className="hidden lg:block w-72 xl:w-80 h-full border-r border-gray-100 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-800/20 animate-pulse shrink-0" />
                        }
                    >
                        <DesktopFilterSidebar />
                    </Suspense>

                    <div className="px-4 lg:px-8 py-3 lg:py-6 flex-1 min-w-0 flex flex-col lg:h-full lg:overflow-y-auto">
                        <Suspense fallback={<MarketplaceSkeleton count={10} />}>
                            <MarketplaceFeed
                                initialProducts={products}
                                initialHasMore={hasMore}
                                hasDbError={hasDbError}
                            />
                        </Suspense>
                    </div>
                </div>
            </div>
        </div>
    );
}
