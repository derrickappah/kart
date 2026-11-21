'use client';

import { useIsNavigationPending } from '@/lib/navStatus';

export default function NavigationProgress() {
    const pending = useIsNavigationPending();

    if (!pending) return null;

    return (
        <div
            aria-hidden="true"
            className="fixed top-0 left-0 right-0 z-[200] h-[2.5px] pointer-events-none overflow-hidden bg-primary/15"
        >
            <div className="h-full w-1/2 bg-gradient-to-r from-transparent via-primary to-primary animate-[kart-nav-progress_0.9s_ease-in-out_infinite]" />
            <style jsx>{`
                @keyframes kart-nav-progress {
                    0% {
                        transform: translateX(-100%);
                    }
                    100% {
                        transform: translateX(250%);
                    }
                }
            `}</style>
        </div>
    );
}
