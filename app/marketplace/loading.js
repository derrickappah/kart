import MarketplaceSkeleton from './MarketplaceSkeleton';

/**
 * Loading skeleton for the /marketplace page.
 * Matches both mobile single-column and desktop 2-column layouts to minimise CLS.
 */
export default function Loading() {
    return (
        <div className="bg-white dark:bg-[#242428] min-h-[calc(100dvh-130px)] md:min-h-0 md:h-full font-display antialiased flex flex-col">
            <div className="w-full max-w-none mx-0 relative flex flex-1 flex-col min-h-0 md:h-full bg-white dark:bg-[#242428] px-0">
                <div className="flex flex-1 min-h-0 md:h-full md:overflow-hidden">
                    <div className="hidden lg:block w-72 xl:w-80 h-full border-r border-gray-100 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-800/20 animate-pulse shrink-0" />
                    <div className="px-4 sm:px-6 lg:px-8 py-3 md:py-5 lg:py-6 flex-1 min-w-0 flex flex-col">
                        <MarketplaceSkeleton count={10} />
                    </div>
                </div>
            </div>
        </div>
    );
}
