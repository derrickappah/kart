'use client';

import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import Image from 'next/image';
import { useState, useTransition } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { categoryDetails } from '@/utils/categories';

const conditionDetails = [
    { name: 'New', desc: 'Brand new, sealed' },
    { name: 'Like New', desc: 'Flawless, barely used' },
    { name: 'Good', desc: 'Fully working, minor wear' },
    { name: 'Fair', desc: 'Noticeable wear, works fine' },
    { name: 'Acceptable', desc: 'Heavy signs of use' },
];

const sortOptions = [
    { value: 'newest', label: 'Newest First' },
    { value: 'price-low', label: 'Price: Low to High' },
    { value: 'price-high', label: 'Price: High to Low' },
    { value: 'oldest', label: 'Oldest First' },
];

const pricePresets = [
    { label: 'Under ₵20', max: '20' },
    { label: 'Under ₵50', max: '50' },
    { label: 'Under ₵100', max: '100' },
    { label: 'Under ₵200', max: '200' },
];

const popularCampuses = [
    { name: 'University of Ghana', short: 'UG' },
    { name: 'KNUST', short: 'KNUST' },
    { name: 'University of Cape Coast', short: 'UCC' },
    { name: 'UPSA', short: 'UPSA' },
    { name: 'Ashesi University', short: 'Ashesi' },
    { name: 'Accra Technical University', short: 'ATU' }
];

export default function DesktopFilterSidebar() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const [isPending, startTransition] = useTransition();

    const selectedCategories = searchParams.get('category') ? searchParams.get('category').split(',') : [];
    const selectedConditions = searchParams.get('condition') ? searchParams.get('condition').split(',') : [];
    const minPrice = searchParams.get('minPrice') || '';
    const maxPrice = searchParams.get('maxPrice') || '';
    const currentCampus = searchParams.get('campus') || '';
    const currentSort = searchParams.get('sort') || 'newest';

    const [localMin, setLocalMin] = useState(minPrice);
    const [localMax, setLocalMax] = useState(maxPrice);
    const [showMoreCategories, setShowMoreCategories] = useState(false);

    const hasActiveFilters = Boolean(
        selectedCategories.length > 0 ||
        selectedConditions.length > 0 ||
        minPrice ||
        maxPrice ||
        currentCampus ||
        (currentSort && currentSort !== 'newest')
    );

    const updateFilterParams = (updater) => {
        const next = new URLSearchParams(searchParams.toString());
        updater(next);
        startTransition(() => {
            router.push(`/marketplace?${next.toString()}`, { scroll: false });
        });
    };

    const handleCategoryToggle = (categoryName) => {
        updateFilterParams((params) => {
            let nextCats = [...selectedCategories];
            if (nextCats.includes(categoryName)) {
                nextCats = nextCats.filter((c) => c !== categoryName);
            } else {
                nextCats.push(categoryName);
            }
            if (nextCats.length > 0) {
                params.set('category', nextCats.join(','));
            } else {
                params.delete('category');
            }
        });
    };

    const handleConditionToggle = (conditionName) => {
        updateFilterParams((params) => {
            let nextConds = [...selectedConditions];
            if (nextConds.includes(conditionName)) {
                nextConds = nextConds.filter((c) => c !== conditionName);
            } else {
                nextConds.push(conditionName);
            }
            if (nextConds.length > 0) {
                params.set('condition', nextConds.join(','));
            } else {
                params.delete('condition');
            }
        });
    };

    const handleCampusSelect = (campusName) => {
        updateFilterParams((params) => {
            if (currentCampus === campusName) {
                params.delete('campus');
            } else {
                params.set('campus', campusName);
            }
        });
    };

    const handlePriceApply = (e) => {
        e?.preventDefault();
        updateFilterParams((params) => {
            if (localMin && !isNaN(Number(localMin)) && Number(localMin) >= 0) {
                params.set('minPrice', localMin);
            } else {
                params.delete('minPrice');
            }
            if (localMax && !isNaN(Number(localMax)) && Number(localMax) >= 0) {
                params.set('maxPrice', localMax);
            } else {
                params.delete('maxPrice');
            }
        });
    };

    const handlePricePreset = (maxVal) => {
        setLocalMin('');
        setLocalMax(maxVal);
        updateFilterParams((params) => {
            params.delete('minPrice');
            params.set('maxPrice', maxVal);
        });
    };

    const handleSortChange = (sortVal) => {
        updateFilterParams((params) => {
            if (sortVal === 'newest') {
                params.delete('sort');
            } else {
                params.set('sort', sortVal);
            }
        });
    };

    const handleClearAll = () => {
        setLocalMin('');
        setLocalMax('');
        const search = searchParams.get('search');
        startTransition(() => {
            router.push(search ? `/marketplace?search=${encodeURIComponent(search)}` : '/marketplace', { scroll: false });
        });
    };

    const visibleCategories = showMoreCategories ? categoryDetails : categoryDetails.slice(0, 7);

    return (
        <aside className="hidden lg:block w-72 shrink-0 self-stretch">
            <div className="sticky top-20 bg-white dark:bg-[#242428] border border-gray-100 dark:border-gray-800 rounded-2xl p-5 shadow-sm space-y-6 h-[calc(100vh-5.5rem)] overflow-y-auto no-scrollbar">
                {/* Header */}
                <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800">
                    <div className="flex items-center gap-2">
                        <DynamicLucideIcon name="filter_list" size={18} className="text-primary" />
                        <h2 className="text-base font-black text-gray-900 dark:text-white">Filters</h2>
                    </div>
                    {hasActiveFilters && (
                        <button
                            type="button"
                            onClick={handleClearAll}
                            className="text-xs font-bold text-primary hover:text-primary-dark transition-colors"
                        >
                            Reset All
                        </button>
                    )}
                </div>

                {/* Sort By */}
                <div className="space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">Sort By</h3>
                    <div className="space-y-1">
                        {sortOptions.map((opt) => (
                            <button
                                key={opt.value}
                                type="button"
                                onClick={() => handleSortChange(opt.value)}
                                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors text-left ${
                                    currentSort === opt.value
                                        ? 'bg-primary/10 text-primary font-bold'
                                        : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800/60'
                                }`}
                            >
                                <span>{opt.label}</span>
                                {currentSort === opt.value && (
                                    <DynamicLucideIcon name="check" size={14} className="text-primary" />
                                )}
                            </button>
                        ))}
                    </div>
                </div>

                {/* Campus Filter */}
                <div className="space-y-2.5 pt-3 border-t border-gray-100 dark:border-gray-800">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">Campus</h3>
                    <div className="flex flex-wrap gap-1.5">
                        <button
                            type="button"
                            onClick={() => handleCampusSelect('')}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                                !currentCampus
                                    ? 'bg-primary text-white'
                                    : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                            }`}
                        >
                            All
                        </button>
                        {popularCampuses.map((camp) => {
                            const isSelected = currentCampus === camp.name || currentCampus === camp.short;
                            return (
                                <button
                                    key={camp.name}
                                    type="button"
                                    onClick={() => handleCampusSelect(camp.name)}
                                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                                        isSelected
                                            ? 'bg-primary text-white'
                                            : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                                    }`}
                                >
                                    {camp.short}
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* Categories */}
                <div className="space-y-2.5 pt-3 border-t border-gray-100 dark:border-gray-800">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">Category</h3>
                    <div className="space-y-1">
                        {visibleCategories.map((cat) => {
                            const isSelected = selectedCategories.includes(cat.name);
                            return (
                                <button
                                    key={cat.name}
                                    type="button"
                                    onClick={() => handleCategoryToggle(cat.name)}
                                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-medium transition-colors text-left ${
                                        isSelected
                                            ? 'bg-primary/10 text-primary font-bold'
                                            : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800/60'
                                    }`}
                                >
                                    <div className="flex items-center gap-2 truncate">
                                        <div className="size-4 relative shrink-0">
                                            {cat.image ? (
                                                <Image src={cat.image} alt="" fill className="object-contain" />
                                            ) : (
                                                <DynamicLucideIcon name="category" size={14} className="text-gray-400" />
                                            )}
                                        </div>
                                        <span className="truncate">{cat.name}</span>
                                    </div>
                                    <input
                                        type="checkbox"
                                        checked={isSelected}
                                        onChange={() => {}}
                                        aria-label={cat.name}
                                        className="rounded border-gray-300 text-primary focus:ring-primary size-3.5 pointer-events-none"
                                    />
                                </button>
                            );
                        })}
                    </div>

                    {categoryDetails.length > 7 && (
                        <button
                            type="button"
                            onClick={() => setShowMoreCategories((prev) => !prev)}
                            className="text-xs font-bold text-primary hover:underline pt-1 block"
                        >
                            {showMoreCategories ? 'Show fewer' : `+ ${categoryDetails.length - 7} more categories`}
                        </button>
                    )}
                </div>

                {/* Price Range */}
                <div className="space-y-2.5 pt-3 border-t border-gray-100 dark:border-gray-800">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">Price Range (₵)</h3>

                    {/* Quick Presets */}
                    <div className="grid grid-cols-2 gap-1.5">
                        {pricePresets.map((preset) => (
                            <button
                                key={preset.label}
                                type="button"
                                onClick={() => handlePricePreset(preset.max)}
                                className={`px-2 py-1.5 rounded-lg text-[11px] font-bold text-center transition-colors ${
                                    maxPrice === preset.max && !minPrice
                                        ? 'bg-primary text-white'
                                        : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                                }`}
                            >
                                {preset.label}
                            </button>
                        ))}
                    </div>

                    {/* Min / Max Inputs */}
                    <form onSubmit={handlePriceApply} className="flex items-center gap-2 pt-1">
                        <input
                            type="number"
                            min="0"
                            placeholder="Min"
                            value={localMin}
                            onChange={(e) => setLocalMin(e.target.value)}
                            className="w-full h-8 px-2.5 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:border-primary"
                        />
                        <span className="text-gray-400 text-xs">–</span>
                        <input
                            type="number"
                            min="0"
                            placeholder="Max"
                            value={localMax}
                            onChange={(e) => setLocalMax(e.target.value)}
                            className="w-full h-8 px-2.5 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:border-primary"
                        />
                        <button
                            type="submit"
                            className="h-8 px-3 rounded-lg bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-xs font-bold hover:opacity-90 transition-opacity shrink-0"
                        >
                            Go
                        </button>
                    </form>
                </div>

                {/* Condition */}
                <div className="space-y-2.5 pt-3 border-t border-gray-100 dark:border-gray-800">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">Condition</h3>
                    <div className="space-y-1">
                        {conditionDetails.map((cond) => {
                            const isSelected = selectedConditions.includes(cond.name);
                            return (
                                <button
                                    key={cond.name}
                                    type="button"
                                    onClick={() => handleConditionToggle(cond.name)}
                                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs font-medium transition-colors text-left ${
                                        isSelected
                                            ? 'bg-primary/10 text-primary font-bold'
                                            : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800/60'
                                    }`}
                                >
                                    <span>{cond.name}</span>
                                    <input
                                        type="checkbox"
                                        checked={isSelected}
                                        onChange={() => {}}
                                        aria-label={cond.name}
                                        className="rounded border-gray-300 text-primary focus:ring-primary size-3.5 pointer-events-none"
                                    />
                                </button>
                            );
                        })}
                    </div>
                </div>
            </div>
        </aside>
    );
}
