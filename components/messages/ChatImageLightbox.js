'use client';

import { useEffect, useState } from 'react';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';

export default function ChatImageLightbox({ imageUrl, senderName = 'Photo', onClose }) {
    const [zoomed, setZoomed] = useState(false);

    useEffect(() => {
        if (!imageUrl) return;
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') onClose?.();
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [imageUrl, onClose]);

    if (!imageUrl) return null;

    return (
        <div
            className="fixed inset-0 z-[100] bg-black/95 flex flex-col items-center justify-center animate-fade-in select-none"
            onClick={() => onClose?.()}
            role="dialog"
            aria-modal="true"
            aria-label="Image preview"
        >
            {/* Top gradient header matching Android ChatImageLightbox */}
            <div
                className="absolute top-0 inset-x-0 z-10 flex items-center justify-between px-4 py-3 bg-gradient-to-b from-black/75 to-transparent"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex items-center gap-2 min-w-0">
                    <button
                        type="button"
                        onClick={() => onClose?.()}
                        className="size-10 flex items-center justify-center rounded-full text-white hover:bg-white/15 transition-colors"
                        aria-label="Close preview"
                    >
                        <DynamicLucideIcon name="arrow_back" size={22} />
                    </button>
                    <span className="text-white font-semibold text-base truncate">{senderName}</span>
                </div>

                <div className="flex items-center gap-1">
                    <button
                        type="button"
                        onClick={() => setZoomed((z) => !z)}
                        className="size-10 flex items-center justify-center rounded-full text-white/90 hover:bg-white/15 transition-colors"
                        aria-label={zoomed ? 'Zoom out' : 'Zoom in'}
                        title={zoomed ? 'Zoom out' : 'Zoom in'}
                    >
                        <DynamicLucideIcon name={zoomed ? 'zoom_out' : 'zoom_in'} size={20} />
                    </button>
                    <a
                        href={imageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="size-10 flex items-center justify-center rounded-full text-white/90 hover:bg-white/15 transition-colors"
                        aria-label="Open original image"
                        title="Open original"
                    >
                        <DynamicLucideIcon name="open_in_new" size={19} />
                    </a>
                </div>
            </div>

            {/* Zoomable Image */}
            <div
                className="w-full h-full flex items-center justify-center p-4 md:p-10 overflow-auto"
                onClick={(e) => {
                    if (e.target === e.currentTarget) onClose?.();
                }}
            >
                <img
                    src={imageUrl}
                    alt="Shared photo"
                    onClick={(e) => {
                        e.stopPropagation();
                        setZoomed((z) => !z);
                    }}
                    className={`max-h-[88vh] max-w-[94vw] object-contain rounded-lg transition-transform duration-200 ease-out ${
                        zoomed ? 'scale-150 cursor-zoom-out' : 'scale-100 cursor-zoom-in'
                    }`}
                />
            </div>
        </div>
    );
}
