export function MarketplaceSkeleton({ count = 10 }) {
    return (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4 md:gap-5 pb-2" aria-busy="true" aria-label="Loading marketplace listings">
            {Array.from({ length: count }).map((_, i) => (
                <div key={i} className="flex flex-col gap-2">
                    <div className="w-full aspect-[4/5] bg-gray-100 dark:bg-[#2f2f35] rounded-xl shimmer" />
                    <div className="h-3.5 w-3/4 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                    <div className="h-4 w-1/2 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                    <div className="h-3 w-1/3 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                </div>
            ))}
        </div>
    );
}

export default MarketplaceSkeleton;
