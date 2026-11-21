'use client';

import { useRef } from 'react';
import Image from 'next/image';
import InstantLink from './InstantLink';
import WishlistButton from './WishlistButton';
import AdTracker from './AdTracker';
import DynamicLucideIcon from './DynamicLucideIcon';
import { toSentenceCase, formatPrice } from '../utils/formatters';

export default function FeaturedSlider({ products = [] }) {
    const sliderRef = useRef(null);

    if (!products || products.length === 0) return null;

    const scroll = (direction) => {
        if (sliderRef.current) {
            const scrollAmount = direction === 'left' ? -380 : 380;
            sliderRef.current.scrollBy({ left: scrollAmount, behavior: 'smooth' });
        }
    };

    return (
        <div className="relative group w-full">
            {/* Tablet & Desktop Navigation Chevrons */}
            <button
                type="button"
                onClick={() => scroll('left')}
                aria-label="Previous featured items"
                className="hidden md:flex absolute -left-3 lg:-left-4 top-[40%] -translate-y-1/2 z-20 size-10 items-center justify-center rounded-full bg-white dark:bg-[#2d2d32] border border-gray-200 dark:border-gray-700 shadow-lg text-gray-700 dark:text-gray-200 hover:scale-110 active:scale-95 transition-all opacity-0 group-hover:opacity-100"
            >
                <DynamicLucideIcon name="chevron_left" size={22} />
            </button>

            <button
                type="button"
                onClick={() => scroll('right')}
                aria-label="Next featured items"
                className="hidden md:flex absolute -right-3 lg:-right-4 top-[40%] -translate-y-1/2 z-20 size-10 items-center justify-center rounded-full bg-white dark:bg-[#2d2d32] border border-gray-200 dark:border-gray-700 shadow-lg text-gray-700 dark:text-gray-200 hover:scale-110 active:scale-95 transition-all opacity-0 group-hover:opacity-100"
            >
                <DynamicLucideIcon name="chevron_right" size={22} />
            </button>

            <div
                ref={sliderRef}
                className="flex w-full overflow-x-auto px-5 sm:px-0 pb-6 no-scrollbar gap-4 md:gap-5 scroll-smooth"
                style={{ WebkitOverflowScrolling: 'touch' }}
            >
                {products.map((product) => {
                    const cardContent = (
                        <InstantLink
                            href={`/marketplace/${product.id}`}
                            productPreview={product}
                            warmInViewport={true}
                            className="min-w-[160px] w-[160px] sm:min-w-[175px] sm:w-[175px] md:min-w-[185px] md:w-[185px] lg:min-w-[195px] lg:w-[195px] group flex flex-col gap-2 relative h-full cursor-pointer shrink-0"
                        >
                            {/* 4:5 Aspect Ratio Image container with grey border */}
                            <div className="relative aspect-[4/5] w-full overflow-hidden rounded-xl bg-gray-100 dark:bg-[#2d2d32] border dark:border-gray-700/50">
                                <Image
                                    src={product.image_url || product.images?.[0] || '/placeholder.png'}
                                    alt={product.title}
                                    fill
                                    sizes="(max-width: 1024px) 160px, 200px"
                                    className="object-cover transition-transform duration-500 group-hover:scale-105"
                                />

                                {product.condition && (
                                    <div className="absolute bottom-2.5 left-2.5 px-2 py-0.5 bg-black/60 backdrop-blur-md rounded text-[9px] font-black text-white uppercase tracking-wider">
                                        {product.condition}
                                    </div>
                                )}
                                <WishlistButton productId={product.id} />
                            </div>

                            {/* Identical metadata structure */}
                            <div className="flex flex-col gap-0.5 px-1">
                                <h3 className="text-sm font-bold text-gray-900 dark:text-white line-clamp-2 leading-snug">{toSentenceCase(product.title)}</h3>
                                <p className="text-primary text-base font-extrabold">₵ {formatPrice(product.price)}</p>
                                <div className="flex items-center gap-1 text-gray-400">
                                    <DynamicLucideIcon name="location_on" size={14} className="text-[14px]" aria-hidden="true" />
                                    <p className="text-[10px] font-bold truncate uppercase">{product.campus || 'On Campus'}</p>
                                </div>
                            </div>
                        </InstantLink>
                    );

                    return product.advertisement_id ? (
                        <AdTracker key={product.id} advertisementId={product.advertisement_id}>
                            {cardContent}
                        </AdTracker>
                    ) : (
                        <div key={product.id} className="contents">
                            {cardContent}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
