/**
 * Normalizes a pathname string from usePathname() with resilient fallback
 * to window.location.pathname on the client to avoid SSR/hydration mismatches
 * on mobile hard refresh, PWA home shortcuts, or Capacitor WebViews.
 */
export function getNormalizedPathname(pathname) {
    let p = pathname;
    if (!p && typeof window !== 'undefined') {
        p = window.location.pathname;
    }
    if (!p || p === '' || p === '/index' || p === '/index.html') {
        return '/';
    }
    return p;
}

/**
 * Checks whether a pathname represents the root home page.
 */
export function isHomeRoute(pathname) {
    const p = getNormalizedPathname(pathname);
    return p === '/';
}
