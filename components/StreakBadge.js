'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Animated streak badge.
 *
 * `public/streak.json` is ~330 KB and lottie-web parses the animation data once
 * per mounted player. Product grids render dozens of badges, so statically
 * importing both made every first visit download and parse that payload before
 * the grid could settle.
 *
 * Now the player and the JSON are only fetched when a badge actually scrolls
 * into view, which keeps them out of the initial page chunk entirely.
 */
export default function StreakBadge({ className = 'size-6' }) {
    const ref = useRef(null);
    const [visible, setVisible] = useState(false);
    const [LottiePlayer, setLottiePlayer] = useState(null);
    const [animationData, setAnimationData] = useState(null);

    useEffect(() => {
        const el = ref.current;
        if (!el) return;

        if (typeof IntersectionObserver === 'undefined') {
            setVisible(true);
            return;
        }

        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    setVisible(true);
                    observer.disconnect();
                }
            },
            { rootMargin: '100px' }
        );

        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        if (!visible) return;
        let active = true;

        Promise.all([import('lottie-react'), import('@/public/streak.json')])
            .then(([lottie, streak]) => {
                if (!active) return;
                setLottiePlayer(() => lottie.default || lottie.Lottie);
                setAnimationData(streak.default || streak);
            })
            .catch(() => {
                // Badge is decorative — silently keep the empty placeholder.
            });

        return () => {
            active = false;
        };
    }, [visible]);

    return (
        <div
            ref={ref}
            className={`pointer-events-none flex items-center justify-center ${className}`}
            aria-hidden="true"
        >
            {LottiePlayer && animationData ? (
                <LottiePlayer animationData={animationData} loop className="w-full h-full" />
            ) : null}
        </div>
    );
}
