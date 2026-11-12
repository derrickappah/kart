'use client';

import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import { useState, useTransition, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';

function SearchInput({ placeholder, showFilter, leftContent, hideFilter, rightContent, value, onChange, onSubmit, onClear, isSearching = false }) {
    const searchParams = useSearchParams();
    const router = useRouter();
    const searchVal = searchParams.get('search') || '';
    
    const isControlled = value !== undefined && onChange !== undefined;
    const [localQuery, setLocalQuery] = useState(searchVal);
    const query = isControlled ? value : localQuery;

    const [prevSearch, setPrevSearch] = useState(searchVal);
    const [isPending, startTransition] = useTransition();
    const [isExpanded, setIsExpanded] = useState(isControlled ? !!value : !!searchVal);
    const [isAnimating, setIsAnimating] = useState(false);

    // Sync input value with external URL changes (e.g. back button, clears)
    if (!isControlled && searchVal !== prevSearch) {
        setPrevSearch(searchVal);
        setLocalQuery(searchVal);
        if (searchVal) {
            setIsExpanded(true);
        }
    }

    // Form submit handlers
    const handleSearch = (e) => {
        e.preventDefault();
        if (onSubmit) {
            onSubmit(query);
            return;
        }
        if (isControlled) {
            return;
        }
        const next = new URLSearchParams(searchParams.toString());
        const trimmed = query.trim();
        if (trimmed) {
            next.set('search', trimmed);
        } else {
            next.delete('search');
        }
        const queryString = next.toString();
        startTransition(() => {
            router.push(`/marketplace${queryString ? `?${queryString}` : ''}`);
        });
    };

    const handleClear = () => {
        if (isControlled) {
            onChange('');
        } else {
            setLocalQuery('');
        }
        if (onClear) {
            onClear();
            return;
        }
        if (isControlled) {
            return;
        }
        const next = new URLSearchParams(searchParams.toString());
        next.delete('search');
        const queryString = next.toString();
        startTransition(() => {
            router.push(`/marketplace${queryString ? `?${queryString}` : ''}`);
        });
    };

    // Calculate count of active filters for badge notification
    const activeFilterCount = [
        searchParams.get('category'),
        searchParams.get('condition'),
        searchParams.get('minPrice') || searchParams.get('maxPrice'),
        searchParams.get('campus'),
        searchParams.get('sort') && searchParams.get('sort') !== 'newest' ? 'sort' : null,
    ].filter(Boolean).length;

    const handleOpenFilters = () => {
        window.dispatchEvent(new CustomEvent('open-filters'));
    };

    const showHighlight = isExpanded && isAnimating;

    // Header layout with complex transitions for expanded/collapsed states
    if (showFilter) {
        return (
            <div className="relative flex items-center justify-between w-full h-14 px-1">
                
                {/* 1. Left Content (Logo): Vanishes smoothly on expand, restores smoothly on collapse */}
                <div
                    className={`absolute left-1 flex items-center transition-all [transition-timing-function:cubic-bezier(0.4,0,0.2,1)] transform origin-left w-full ${
                        isExpanded 
                            ? 'opacity-0 -translate-x-4 max-w-0 overflow-hidden pointer-events-none duration-[600ms]' 
                            : leftContent 
                                ? hideFilter
                                    ? 'opacity-100 translate-x-0 max-w-[calc(100%-60px)] duration-[200ms]'
                                    : 'opacity-100 translate-x-0 max-w-[calc(100%-120px)] duration-[200ms]'
                                : 'opacity-100 translate-x-0 max-w-[120px] duration-[200ms]'
                    }`}
                >
                    {leftContent || (
                        <Link href="/" className="flex items-center">
                            <Image
                                src="/logo.png"
                                alt="KART Logo"
                                width={95}
                                height={38}
                                style={{ width: '95px', height: 'auto' }}
                                className="object-contain"
                                priority
                            />
                        </Link>
                    )}
                </div>

                {/* 2. Search Container (Input Wrapper): Animates from collapsed button to full-width text container */}
                <form
                    onSubmit={handleSearch}
                    onClick={() => {
                        if (!isExpanded) {
                            setIsExpanded(true);
                            setIsAnimating(true);
                            setTimeout(() => {
                                setIsAnimating(false);
                            }, 900);
                        }
                    }}
                    role="search"
                    aria-label="Search marketplace listings"
                    className={`absolute border [transition-timing-function:cubic-bezier(0.4,0,0.2,1)] ${
                        isExpanded 
                            ? `z-20 flex items-center left-1 right-20 h-11 bg-gray-50 dark:bg-[#2d2d32] rounded-full px-4 shadow-[0_16px_48px_rgba(0,0,0,0.2),0_4px_16px_rgba(0,0,0,0.08)] dark:shadow-[0_16px_48px_rgba(0,0,0,0.7),0_4px_16px_rgba(0,0,0,0.4)] focus-within:shadow-[0_20px_56px_rgba(0,0,0,0.26),0_8px_20px_rgba(0,0,0,0.12)] dark:focus-within:shadow-[0_20px_56px_rgba(0,0,0,0.85),0_8px_20px_rgba(0,0,0,0.5)] cursor-text transition-all duration-[900ms] ${
                                showHighlight 
                                    ? 'ring-2 ring-primary border-transparent' 
                                    : 'ring-0 border-gray-200 dark:border-gray-700'
                              }`
                            : hideFilter
                                ? rightContent
                                    ? 'flex items-center left-[calc(100%-92px)] right-[46px] size-11 bg-slate-100/80 dark:bg-[#2d2d32] border-0 rounded-full hover:bg-slate-200/80 dark:hover:bg-[#38383e] cursor-pointer transition-all duration-[200ms]'
                                    : 'flex items-center left-[calc(100%-48px)] right-1 size-11 bg-slate-100/80 dark:bg-[#2d2d32] border-0 rounded-full hover:bg-slate-200/80 dark:hover:bg-[#38383e] cursor-pointer transition-all duration-[200ms]'
                                : 'flex items-center left-[calc(100%-104px)] right-[56px] size-11 bg-slate-100/80 dark:bg-[#2d2d32] border-0 rounded-full hover:bg-slate-200/80 dark:hover:bg-[#38383e] cursor-pointer transition-all duration-[200ms]'
                    }`}
                >
                    {/* Centered Input element with symmetric clearance padding */}
                    <input
                        type="text"
                        inputMode="search"
                        className={`w-full bg-transparent text-sm font-bold text-gray-900 placeholder-gray-400 dark:text-white border-none p-0 text-left pl-7 pr-10 transition-all outline-none focus:outline-none focus:ring-0 focus:ring-transparent focus:border-transparent focus-visible:outline-none focus-visible:ring-0 shadow-none focus:shadow-none ${
                            isExpanded 
                                ? 'opacity-100 pointer-events-auto duration-500 delay-[400ms]' 
                                : 'opacity-0 pointer-events-none duration-[100ms]'
                        }`}
                        placeholder={placeholder}
                        value={query}
                        onChange={(e) => isControlled ? onChange(e.target.value) : setLocalQuery(e.target.value)}
                        aria-label="Search listings"
                        autoComplete="off"
                        maxLength={200}
                        disabled={!isExpanded}
                        ref={(input) => {
                            if (input && isExpanded && document.activeElement !== input && !query) {
                                input.focus();
                            }
                        }}
                    />

                    {/* Single clear/close button inside input bounds */}
                    {query && isExpanded && (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                handleClear();
                            }}
                            aria-label="Clear search"
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-white transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-full shrink-0"
                        >
                            <DynamicLucideIcon name="close" size={16} aria-hidden="true" />
                        </button>
                    )}
                </form>

                {/* 3. Sliding Search Icon Button */}
                <button
                    type="button"
                    onClick={() => {
                        if (!isExpanded) {
                            setIsExpanded(true);
                            setIsAnimating(true);
                            setTimeout(() => {
                                setIsAnimating(false);
                            }, 900);
                        }
                    }}
                    aria-label="Search"
                    className={`absolute h-11 flex items-center justify-center [transition-timing-function:cubic-bezier(0.4,0,0.2,1)] z-20 ${
                        isExpanded 
                            ? 'left-5 w-5 pointer-events-none text-primary transition-all duration-[900ms]' 
                            : hideFilter
                                ? rightContent
                                    ? 'left-[calc(100%-80px)] w-6 text-gray-900 dark:text-white cursor-pointer transition-all duration-[200ms]'
                                    : 'left-[calc(100%-37px)] w-6 text-gray-900 dark:text-white cursor-pointer transition-all duration-[200ms]'
                                : 'left-[calc(100%-93px)] w-6 text-gray-900 dark:text-white cursor-pointer transition-all duration-[200ms]'
                    }`}
                >
                    {isSearching || isPending ? (
                        <div className="size-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                    ) : (
                        <DynamicLucideIcon name="search" size={22} className="text-gray-900 dark:text-white" aria-hidden="true" />
                    )}
                </button>

                {/* 4. Cancel Button */}
                <div
                    className={`absolute right-1 [transition-timing-function:cubic-bezier(0.4,0,0.2,1)] overflow-hidden ${
                        isExpanded 
                            ? 'max-w-[70px] opacity-100 translate-x-0 transition-all duration-[900ms]' 
                            : 'max-w-0 opacity-0 translate-x-4 pointer-events-none transition-all duration-[150ms]'
                    }`}
                >
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            setIsExpanded(false);
                            setIsAnimating(false);
                            if (query || searchVal) {
                                handleClear();
                            }
                        }}
                        className="text-sm font-black text-primary hover:text-primary/80 transition-colors whitespace-nowrap h-11 flex items-center"
                    >
                        Cancel
                    </button>
                </div>

                {/* 5. Filter Icon Button */}
                {!hideFilter && (
                    <div
                        className={`absolute right-1 [transition-timing-function:cubic-bezier(0.4,0,0.2,1)] overflow-hidden ${
                            isExpanded 
                                ? 'max-w-0 opacity-0 scale-90 translate-x-4 pointer-events-none transition-all duration-[900ms]' 
                                : 'max-w-[52px] opacity-100 scale-100 translate-x-0 transition-all duration-[200ms]'
                        }`}
                    >
                        <button
                            type="button"
                            onClick={handleOpenFilters}
                            aria-label={
                                activeFilterCount > 0
                                    ? `Filter & Sort — ${activeFilterCount} filters active`
                                    : 'Filter & Sort'
                            }
                            className="size-11 flex items-center justify-center rounded-full bg-slate-100/80 dark:bg-[#2d2d32] border-0 text-gray-900 dark:text-white hover:bg-slate-200/80 dark:hover:bg-[#38383e] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary relative shrink-0"
                        >
                            <DynamicLucideIcon name="tune" size={22} className="text-gray-900 dark:text-white" aria-hidden="true" />
                            {activeFilterCount > 0 && (
                                <span
                                    className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-primary text-white text-[10px] font-black rounded-full flex items-center justify-center border border-white dark:border-[#242428] shadow-sm leading-none"
                                    aria-hidden="true"
                                >
                                    {activeFilterCount}
                                </span>
                            )}
                        </button>
                    </div>
                )}

                {/* 6. Right Content (e.g. NotificationBell): Fades out on expand */}
                {rightContent && (
                    <div
                        className={`absolute right-1 flex items-center [transition-timing-function:cubic-bezier(0.4,0,0.2,1)] ${
                            isExpanded 
                                ? 'opacity-0 scale-90 translate-x-4 pointer-events-none transition-all duration-[600ms]' 
                                : 'opacity-100 scale-100 translate-x-0 transition-all duration-[200ms]'
                        }`}
                    >
                        {rightContent}
                    </div>
                )}
            </div>
        );
    }

    // Default standalone inline SearchBar form (used in main page hero/lists)
    return (
        <form
            className="group flex w-full items-center rounded-2xl bg-white dark:bg-surface-dark px-4 py-3.5 transition-all focus-within:ring-2 focus-within:ring-primary border border-gray-200 dark:border-gray-700 shadow-soft focus-within:shadow-[0_12px_32px_rgba(0,0,0,0.18)] dark:focus-within:shadow-[0_12px_32px_rgba(0,0,0,0.65)]"
            onSubmit={handleSearch}
            role="search"
            aria-label="Search marketplace listings"
        >
            {isSearching || isPending ? (
                <div className="size-6 border-2 border-primary border-t-transparent rounded-full animate-spin shrink-0" />
            ) : (
                <DynamicLucideIcon
                    name="search"
                    size={24}
                    className="text-[24px] font-bold transition-colors text-primary"
                    aria-hidden="true"
                />
            )}
            <input
                type="search"
                className="ml-3 flex-1 bg-transparent text-base font-semibold text-gray-900 placeholder-gray-500 focus:outline-none dark:text-white dark:placeholder-gray-400 border-none p-0 focus:ring-0"
                placeholder={placeholder}
                value={query}
                onChange={(e) => isControlled ? onChange(e.target.value) : setLocalQuery(e.target.value)}
                aria-label="Search listings"
                autoComplete="off"
                maxLength={200}
            />
            {query && (
                <button
                    type="button"
                    onClick={handleClear}
                    aria-label="Clear search"
                    className="ml-2 flex items-center justify-center text-gray-400 hover:text-gray-700 dark:hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-full"
                >
                    <DynamicLucideIcon name="close" size={18} className="text-[18px]" aria-hidden="true" />
                </button>
            )}
        </form>
    );
}

export default function SearchBar({ placeholder = 'Search', showFilter = false, leftContent, hideFilter = false, rightContent, value, onChange, onSubmit, onClear, isSearching = false }) {
    return (
        <Suspense fallback={
            <div className="flex w-full items-center justify-between h-12 bg-gray-100 dark:bg-[#2d2d32] px-4 rounded-2xl">
                <div className="h-5 w-24 bg-gray-200 dark:bg-gray-700 animate-pulse rounded" />
                <div className="h-8 w-8 bg-gray-200 dark:bg-gray-700 animate-pulse rounded-full" />
            </div>
        }>
            <SearchInput
                placeholder={placeholder}
                showFilter={showFilter}
                leftContent={leftContent}
                hideFilter={hideFilter}
                rightContent={rightContent}
                value={value}
                onChange={onChange}
                onSubmit={onSubmit}
                onClear={onClear}
                isSearching={isSearching}
            />
        </Suspense>
    );
}
