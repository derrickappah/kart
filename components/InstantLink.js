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
 * Link that warms routes on intent (or upfront when `prefetch={true}` is passed),
 * automatically re-warms stale entries after returning from idle tabs,
 * exposes navigation pending progress via `useLinkStatus`, and optionally seeds
 * a product preview snapshot so product cards paint immediately.
 */
export default function InstantLink({
  href,
  children,
  prefetch = false,
  productPreview = null,
  onPointerDown,
  onMouseEnter,
  onFocus,
  onClick,
  ...rest
}) {
  const router = useRouter();
  const warmedAtRef = useRef(0);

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
    } catch {
      // ignore prefetch errors
    }
  }, [href, productPreview, router]);

  return (
    <Link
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
