'use client';

import Link, { useLinkStatus } from 'next/link';
import { useCallback, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { seedProductPreview } from '@/lib/clientCache';
import {
  decrementPendingNav,
  getLastTabWakeAt,
  incrementPendingNav,
} from '@/lib/navStatus';

const PREFETCH_TTL_MS = 120_000;

// Shared single IntersectionObserver across all viewport-warmed links so scrolling stays 60/120fps
let sharedObserver = null;
const observedCallbacks = new WeakMap();

function shouldConserveData() {
  if (typeof navigator === 'undefined') return false;
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (!conn) return false;
  if (conn.saveData) return true;
  const effectiveType = String(conn.effectiveType || '').toLowerCase();
  return effectiveType === 'slow-2g' || effectiveType === '2g';
}

function getSharedViewportObserver() {
  if (sharedObserver || typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
    return sharedObserver;
  }
  sharedObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const cb = observedCallbacks.get(entry.target);
        if (cb) {
          sharedObserver.unobserve(entry.target);
          observedCallbacks.delete(entry.target);
          if (typeof window.requestIdleCallback === 'function') {
            window.requestIdleCallback(() => cb(), { timeout: 1500 });
          } else {
            window.setTimeout(cb, 80);
          }
        }
      }
    },
    { rootMargin: '120px' }
  );
  return sharedObserver;
}

function LinkPendingBridge() {
  const { pending } = useLinkStatus();
  const activeRef = useRef(false);

  useEffect(() => {
    if (pending && !activeRef.current) {
      activeRef.current = true;
      incrementPendingNav();
    } else if (!pending && activeRef.current) {
      activeRef.current = false;
      decrementPendingNav();
    }
  }, [pending]);

  useEffect(() => {
    return () => {
      if (activeRef.current) {
        activeRef.current = false;
        decrementPendingNav();
      }
    };
  }, []);

  return null;
}

/**
 * Native-feel Link:
 * - Warms routes on intent (hover/focus/pointerdown) or upfront (`prefetch={true}`) or when scrolled into view (`warmInViewport`)
 * - Re-warms stale prefetches automatically after returning from idle tabs
 * - Seeds product preview snapshots so product detail screens paint immediately
 * - Reports live transition status to the global top progress bar via `useLinkStatus`
 */
export default function InstantLink({
  href,
  children,
  prefetch = false,
  warmInViewport = false,
  productPreview = null,
  onWarm,
  onPointerDown,
  onMouseEnter,
  onFocus,
  onClick,
  ...rest
}) {
  const router = useRouter();
  const warmedAtRef = useRef(0);
  const linkRef = useRef(null);

  const warm = useCallback(() => {
    if (productPreview) {
      seedProductPreview(productPreview);
    }
    if (typeof href !== 'string' || !href.startsWith('/')) return;

    const now = Date.now();
    const lastWake = getLastTabWakeAt();
    const isFresh =
      warmedAtRef.current > 0 &&
      now - warmedAtRef.current < PREFETCH_TTL_MS &&
      warmedAtRef.current >= lastWake;

    if (isFresh) return;

    warmedAtRef.current = now;
    try {
      router.prefetch(href);
      onWarm?.();
    } catch {
      // ignore prefetch errors
    }
  }, [href, productPreview, router, onWarm]);

  useEffect(() => {
    if (!warmInViewport || shouldConserveData()) return;
    const node = linkRef.current;
    const observer = getSharedViewportObserver();
    if (!node || !observer) return;

    observedCallbacks.set(node, warm);
    observer.observe(node);

    return () => {
      observer.unobserve(node);
      observedCallbacks.delete(node);
    };
  }, [warmInViewport, warm]);

  return (
    <Link
      ref={linkRef}
      href={href}
      prefetch={prefetch}
      onPointerDown={(event) => {
        warm();
        onPointerDown?.(event);
      }}
      onMouseEnter={(event) => {
        warm();
        onMouseEnter?.(event);
      }}
      onFocus={(event) => {
        warm();
        onFocus?.(event);
      }}
      onClick={(event) => {
        if (productPreview) {
          seedProductPreview(productPreview);
        }
        onClick?.(event);
      }}
      {...rest}
    >
      <LinkPendingBridge />
      {children}
    </Link>
  );
}
