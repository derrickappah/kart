'use client';

import Link from 'next/link';
import { useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { seedProductPreview } from '@/lib/clientCache';

/**
 * Link that warms routes on intent (or upfront when `prefetch={true}` is passed)
 * and optionally seeds a product preview snapshot so tapping a product card
 * paints immediately before full server data resolves.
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
  const warmed = useRef(false);

  const warm = useCallback(() => {
    if (productPreview) {
      seedProductPreview(productPreview);
    }
    if (warmed.current) return;
    if (typeof href !== 'string' || !href.startsWith('/')) return;
    warmed.current = true;
    router.prefetch(href);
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
      {children}
    </Link>
  );
}
