'use client';

import { useState } from 'react';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';

export default function ShareModal({ isOpen, onClose, product, onShareSuccess }) {
    const [copied, setCopied] = useState(false);

    if (!isOpen || !product) return null;

    const title = product.title || 'Check this out on KART!';
    const shareText = `Check out this ${product.title} on KART!`;
    const shareUrl = typeof window !== 'undefined' ? window.location.href : '';

    const recordShare = () => {
        if (onShareSuccess) onShareSuccess();
        fetch(`/api/products/${product.id}/increment-shares`, { method: 'POST' }).catch(() => {});
    };

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(shareUrl);
            setCopied(true);
            recordShare();
            setTimeout(() => setCopied(false), 2000);
        } catch (err) {
            console.error('Failed to copy link:', err);
        }
    };

    const handleNativeShare = async () => {
        if (typeof navigator !== 'undefined' && navigator.share) {
            try {
                await navigator.share({
                    title,
                    text: shareText,
                    url: shareUrl,
                });
                recordShare();
                onClose();
            } catch (err) {
                if (err.name !== 'AbortError') {
                    console.error('Native share error:', err);
                }
            }
        }
    };

    const handleWhatsApp = () => {
        recordShare();
        const url = `https://api.whatsapp.com/send?text=${encodeURIComponent(`${shareText} ${shareUrl}`)}`;
        window.open(url, '_blank', 'noopener,noreferrer');
    };

    const handleTwitter = () => {
        recordShare();
        const url = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(shareUrl)}`;
        window.open(url, '_blank', 'noopener,noreferrer');
    };

    const handleTelegram = () => {
        recordShare();
        const url = `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareText)}`;
        window.open(url, '_blank', 'noopener,noreferrer');
    };

    const hasNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

    return (
        <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-sm animate-fade-in"
            onClick={onClose}
            role="dialog"
            aria-modal="true"
            aria-labelledby="share-modal-title"
        >
            <div
                className="w-full sm:max-w-md bg-white dark:bg-[#1a1e22] rounded-t-3xl sm:rounded-3xl shadow-2xl border border-black/5 dark:border-white/10 p-5 sm:p-6 space-y-5 transition-all"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="flex items-center justify-between">
                    <h3 id="share-modal-title" className="text-lg font-bold text-gray-900 dark:text-white">
                        Share Listing
                    </h3>
                    <button
                        onClick={onClose}
                        aria-label="Close modal"
                        className="size-8 flex items-center justify-center rounded-full text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
                    >
                        <DynamicLucideIcon name="close" size={18} aria-hidden="true" />
                    </button>
                </div>

                {/* Share Options Grid */}
                <div className="grid grid-cols-4 gap-3 text-center">
                    {/* WhatsApp */}
                    <button
                        onClick={handleWhatsApp}
                        className="flex flex-col items-center gap-2 group focus:outline-none"
                    >
                        <div className="size-13 sm:size-14 rounded-2xl bg-[#25D366]/10 text-[#25D366] flex items-center justify-center group-hover:scale-105 active:scale-95 transition-all shadow-sm border border-[#25D366]/20">
                            <DynamicLucideIcon name="send" size={24} aria-hidden="true" />
                        </div>
                        <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">WhatsApp</span>
                    </button>

                    {/* X / Twitter */}
                    <button
                        onClick={handleTwitter}
                        className="flex flex-col items-center gap-2 group focus:outline-none"
                    >
                        <div className="size-13 sm:size-14 rounded-2xl bg-black/5 dark:bg-white/10 text-gray-900 dark:text-white flex items-center justify-center group-hover:scale-105 active:scale-95 transition-all shadow-sm border border-black/10 dark:border-white/10">
                            <span className="text-xl font-black">𝕏</span>
                        </div>
                        <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">X</span>
                    </button>

                    {/* Telegram */}
                    <button
                        onClick={handleTelegram}
                        className="flex flex-col items-center gap-2 group focus:outline-none"
                    >
                        <div className="size-13 sm:size-14 rounded-2xl bg-[#229ED9]/10 text-[#229ED9] flex items-center justify-center group-hover:scale-105 active:scale-95 transition-all shadow-sm border border-[#229ED9]/20">
                            <DynamicLucideIcon name="near_me" size={24} aria-hidden="true" />
                        </div>
                        <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">Telegram</span>
                    </button>

                    {/* More / System Share (if supported) or Email */}
                    {hasNativeShare ? (
                        <button
                            onClick={handleNativeShare}
                            className="flex flex-col items-center gap-2 group focus:outline-none"
                        >
                            <div className="size-13 sm:size-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center group-hover:scale-105 active:scale-95 transition-all shadow-sm border border-primary/20">
                                <DynamicLucideIcon name="share" size={24} aria-hidden="true" />
                            </div>
                            <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">More</span>
                        </button>
                    ) : (
                        <button
                            onClick={() => {
                                recordShare();
                                window.location.href = `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(`${shareText} ${shareUrl}`)}`;
                            }}
                            className="flex flex-col items-center gap-2 group focus:outline-none"
                        >
                            <div className="size-13 sm:size-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center group-hover:scale-105 active:scale-95 transition-all shadow-sm border border-primary/20">
                                <DynamicLucideIcon name="mail" size={24} aria-hidden="true" />
                            </div>
                            <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">Email</span>
                        </button>
                    )}
                </div>

                {/* Copy Link Input Bar */}
                <div className="pt-2">
                    <label className="text-xs font-bold text-gray-500 dark:text-gray-400 block mb-2 uppercase tracking-wider">
                        Page Link
                    </label>
                    <div className="flex items-center gap-2 p-1.5 pl-3.5 bg-gray-100 dark:bg-[#121619] rounded-2xl border border-gray-200 dark:border-gray-800">
                        <input
                            type="text"
                            readOnly
                            value={shareUrl}
                            className="flex-1 bg-transparent text-xs text-gray-600 dark:text-gray-300 truncate outline-none select-all"
                        />
                        <button
                            onClick={handleCopy}
                            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shrink-0 ${
                                copied
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-primary text-white hover:bg-primary/90 active:scale-95'
                            }`}
                        >
                            {copied ? (
                                <>
                                    <DynamicLucideIcon name="check" size={14} aria-hidden="true" />
                                    <span>Copied!</span>
                                </>
                            ) : (
                                <span>Copy</span>
                            )}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
