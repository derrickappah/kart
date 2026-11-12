'use client';

import Link from 'next/link';
import { useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Link that prefetches on intent instead of on viewport.
 *
 * `prefetch={true}` on a dynamic route starts a *full* server render (data
 * included) for every card in the viewport. Product grids have dozens of cards,
 * so on a first visit that meant 20+ concurrent RSC renders competing with the
 * page's own images/fonts and with each other.
 *
 * Here the route is only warmed when the user shows intent (pointer down, hover,
 * focus), which keeps the first paint cheap while a tap still gets the loading
 * shell before the click completes.
 */
export default function InstantLink({
  href,
  children,
  prefetch = false,
  onPointerDown,
  onMouseEnter,
  onFocus,
  ...rest
}) {
  const router = useRouter();
  const warmed = useRef(false);

  const warm = useCallback(() => {
    if (warmed.current) return;
    if (typeof href !== 'string' || !href.startsWith('/')) return;
    warmed.current = true;
    router.prefetch(href);
  }, [href, router]);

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
      {...rest}
    >
      {children}
    </Link>
  );
}
