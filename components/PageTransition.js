"use client";

/**
 * Pass-through route wrapper.
 *
 * Previously this animated every route transition from `opacity: 0` over 450ms
 * and forced a `key={pathname}` remount, making even prefetched/cached taps
 * feel sluggish. Rendering directly at full opacity makes page swaps instant.
 */
export default function PageTransition({ children }) {
  return (
    <div className="h-full w-full min-h-full">
      {children}
    </div>
  );
}
