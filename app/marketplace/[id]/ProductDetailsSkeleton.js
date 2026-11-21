'use client';

import { useSyncExternalStore } from 'react';
import { useParams } from 'next/navigation';
import Image from 'next/image';
import { getProductPreview } from '@/lib/clientCache';
import { toSentenceCase, formatPrice } from '@/utils/formatters';

const subscribeNoop = () => () => {};
const getServerSnapshot = () => null;

export function ProductDetailsSkeleton() {
    const params = useParams();
    const rawId = params?.id ? decodeURIComponent(String(params.id)) : null;
    const preview = useSyncExternalStore(
        subscribeNoop,
        () => (rawId ? getProductPreview(rawId) : null),
        getServerSnapshot
    );

    const previewImg = preview?.images?.[0] || preview?.image_url || null;

    return (
        <div className="bg-[#fafafa] dark:bg-[#22262a] text-[#0e181b] dark:text-white antialiased min-h-screen font-display product-details-page" aria-busy="true" aria-label="Loading product details">
            {/* Desktop Top Bar */}
            <div className="max-w-6xl mx-auto px-6 pt-4 hidden lg:flex items-center justify-between">
                <div className="h-6 w-32 bg-gray-100 dark:bg-[#2f2f35] rounded-lg shimmer" />
                <div className="flex items-center gap-2">
                    <div className="size-10 rounded-full bg-gray-100 dark:bg-[#2f2f35] shimmer" />
                    <div className="size-10 rounded-full bg-gray-100 dark:bg-[#2f2f35] shimmer" />
                </div>
            </div>

            {/* Mobile & Tablet Top Floating Bar */}
            <div className="fixed top-0 left-0 right-0 z-50 flex lg:hidden items-center justify-between p-4 sm:px-6 pointer-events-none">
                <div className="size-11 rounded-full bg-black/20 backdrop-blur-md shimmer" />
                <div className="flex gap-2">
                    <div className="size-11 rounded-full bg-black/20 backdrop-blur-md shimmer" />
                    <div className="size-11 rounded-full bg-black/20 backdrop-blur-md shimmer" />
                </div>
            </div>

            <main className="max-w-6xl mx-auto px-0 lg:px-6 py-0 lg:py-6 pb-28 lg:pb-8">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-0 lg:gap-8 items-start">
                    {/* Left Column: Hero Image (or seeded preview) & Thumbnails */}
                    <div className="lg:col-span-7 flex flex-col gap-4 sticky top-0 lg:static z-0">
                        <div className="relative w-full aspect-[4/5] sm:aspect-auto sm:h-[460px] md:h-[500px] lg:h-auto lg:aspect-[4/3] rounded-none lg:rounded-2xl overflow-hidden bg-gray-100 dark:bg-[#2f2f35] shadow-sm">
                            {previewImg ? (
                                <Image
                                    src={previewImg}
                                    alt={preview?.title || 'Product preview'}
                                    fill
                                    priority
                                    sizes="(max-width: 1024px) 100vw, 60vw"
                                    className="object-cover sm:object-contain sm:p-4 sm:pb-10 lg:p-3"
                                />
                            ) : (
                                <div className="w-full h-full shimmer" />
                            )}
                        </div>
                        <div className="hidden lg:flex gap-3">
                            {Array.from({ length: 4 }).map((_, idx) => (
                                <div key={idx} className="size-20 rounded-xl bg-gray-100 dark:bg-[#2f2f35] shimmer" />
                            ))}
                        </div>
                    </div>

                    {/* Right Column: Title, Price, CTAs, Seller & Details */}
                    <div className="lg:col-span-5 px-4 sm:px-6 lg:px-0 pt-6 lg:pt-0 -mt-6 lg:mt-0 relative z-10 bg-[#fafafa] dark:bg-[#22262a] rounded-t-3xl lg:rounded-none">
                        <div className="flex flex-col gap-5">
                            {/* Category & Time */}
                            <div className="flex items-center justify-between gap-2">
                                {preview?.category ? (
                                    <span className="text-xs font-bold uppercase tracking-wider text-primary">{preview.category}</span>
                                ) : (
                                    <div className="h-4 w-20 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                                )}
                                <div className="h-4 w-16 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                            </div>

                            {/* Title & Price */}
                            {preview ? (
                                <div className="flex items-start justify-between gap-4 mt-1">
                                    <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-gray-900 dark:text-white leading-tight">
                                        {toSentenceCase(preview.title)}
                                    </h1>
                                    <p className="text-2xl font-black text-primary shrink-0">
                                        ₵ {formatPrice(preview.price)}
                                    </p>
                                </div>
                            ) : (
                                <div className="flex items-start justify-between gap-4 mt-1">
                                    <div className="flex-1 flex flex-col gap-2">
                                        <div className="h-7 w-3/4 bg-gray-100 dark:bg-[#2f2f35] rounded-lg shimmer" />
                                        <div className="h-7 w-1/2 bg-gray-100 dark:bg-[#2f2f35] rounded-lg shimmer" />
                                    </div>
                                    <div className="h-8 w-24 bg-gray-100 dark:bg-[#2f2f35] rounded-lg shrink-0 shimmer" />
                                </div>
                            )}

                            {/* Rating Skeleton */}
                            <div className="flex items-center gap-2">
                                <div className="h-3.5 w-20 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                                <div className="h-3.5 w-16 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                            </div>

                            {/* Desktop Action CTA Buttons */}
                            <div className="hidden md:flex gap-3 my-1">
                                <div className="flex-1 h-14 rounded-[18px] bg-gray-100 dark:bg-[#2f2f35] shimmer" />
                                <div className="flex-1 h-14 rounded-[18px] bg-gray-100 dark:bg-[#2f2f35] shimmer" />
                            </div>

                            {/* Description */}
                            {preview?.description ? (
                                <div className="flex flex-col gap-2">
                                    <p className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed line-clamp-4 whitespace-pre-line">
                                        {preview.description}
                                    </p>
                                    {preview.condition && (
                                        <span className="inline-flex w-fit items-center px-2.5 py-1 rounded-lg bg-gray-100 dark:bg-[#2f2f35] text-xs font-bold text-gray-700 dark:text-gray-200">
                                            Condition: {preview.condition}
                                        </span>
                                    )}
                                </div>
                            ) : (
                                <div className="flex flex-col gap-2.5">
                                    <div className="h-4 w-full bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                                    <div className="h-4 w-5/6 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                                    <div className="h-4 w-2/3 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                                    <div className="h-4 w-32 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer mt-1" />
                                    <div className="h-4 w-28 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                                </div>
                            )}

                            {/* Pickup Location Skeleton */}
                            <div className="flex flex-col gap-2">
                                <div className="h-5 w-32 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                                <div className="p-4 bg-white dark:bg-[#2c3136] rounded-2xl border border-black/5 dark:border-white/5 shadow-sm flex items-center gap-3">
                                    <div className="size-10 rounded-xl bg-gray-100 dark:bg-[#2f2f35] shrink-0 shimmer" />
                                    <div className="flex-1 flex flex-col gap-1.5">
                                        {preview?.campus ? (
                                            <span className="text-sm font-bold text-gray-900 dark:text-white">{preview.campus}</span>
                                        ) : (
                                            <div className="h-4 w-28 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                                        )}
                                        <div className="h-3 w-48 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Similar Items Section */}
                <div className="relative z-10 bg-[#fafafa] dark:bg-[#22262a] pt-8 md:pt-12 px-4 md:px-0">
                    <div className="h-6 w-36 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer mb-4" />
                    <div className="grid grid-rows-2 grid-flow-col auto-cols-[145px] sm:auto-cols-[165px] md:auto-cols-[185px] gap-3 sm:gap-3.5 overflow-hidden pb-4">
                        {Array.from({ length: 6 }).map((_, i) => (
                            <div key={i} className="flex flex-col gap-1.5">
                                <div className="w-full aspect-[4/5] bg-gray-100 dark:bg-[#2f2f35] rounded-xl shimmer" />
                                <div className="h-3.5 w-3/4 bg-gray-100 dark:bg-[#2f2f35] rounded mt-0.5 shimmer" />
                                <div className="h-4 w-1/2 bg-gray-100 dark:bg-[#2f2f35] rounded shimmer" />
                            </div>
                        ))}
                    </div>
                </div>
            </main>

            {/* Mobile Sticky Bottom Action Bar Skeleton */}
            <div className="fixed bottom-0 left-0 right-0 z-40 md:hidden bg-white/95 dark:bg-[#22262a]/95 backdrop-blur-md border-t border-black/5 dark:border-white/10 rounded-t-3xl p-4 shadow-lg pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
                <div className="flex gap-3">
                    <div className="flex-1 h-12 rounded-[16px] bg-gray-100 dark:bg-[#2f2f35] shimmer" />
                    <div className="flex-1 h-12 rounded-[16px] bg-gray-100 dark:bg-[#2f2f35] shimmer" />
                </div>
            </div>
        </div>
    );
}

export default ProductDetailsSkeleton;
