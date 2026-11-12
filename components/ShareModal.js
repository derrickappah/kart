'use client';

import { useState, useEffect } from 'react';
import Image from 'next/image';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import { formatPrice, toSentenceCase } from '@/utils/formatters';

// Official Brand SVGs for authentic presentation
function WhatsAppIcon({ className = 'size-6' }) {
    return (
        <svg className={className} viewBox="0 0 24 24" fill="currentColor">
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
        </svg>
    );
}

function XTwitterIcon({ className = 'size-5' }) {
    return (
        <svg className={className} viewBox="0 0 24 24" fill="currentColor">
            <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
        </svg>
    );
}

function TelegramIcon({ className = 'size-6' }) {
    return (
        <svg className={className} viewBox="0 0 24 24" fill="currentColor">
            <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
        </svg>
    );
}

function FacebookIcon({ className = 'size-6' }) {
    return (
        <svg className={className} viewBox="0 0 24 24" fill="currentColor">
            <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
        </svg>
    );
}

function LinkedInIcon({ className = 'size-5' }) {
    return (
        <svg className={className} viewBox="0 0 24 24" fill="currentColor">
            <path d="M19 0h-14c-2.761 0-5 2.239-5 5v14c0 2.761 2.239 5 5 5h14c2.762 0 5-2.239 5-5v-14c0-2.761-2.238-5-5-5zm-11 19h-3v-11h3v11zm-1.5-12.268c-.966 0-1.75-.79-1.75-1.764s.784-1.764 1.75-1.764 1.75.79 1.75 1.764-.783 1.764-1.75 1.764zm13.5 12.268h-3v-5.604c0-3.368-4-3.113-4 0v5.604h-3v-11h3v1.765c1.396-2.586 7-2.777 7 2.476v6.759z" />
        </svg>
    );
}

export default function ShareModal({ isOpen, onClose, product, onShareSuccess }) {
    const [copied, setCopied] = useState(false);

    // Close on Escape key press
    useEffect(() => {
        if (!isOpen) return;
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isOpen, onClose]);

    if (!isOpen || !product) return null;

    const title = product.title || 'Check this out on KART!';
    const shareText = `Check out ${product.title} on KART!`;
    const shareUrl = typeof window !== 'undefined' ? window.location.href : '';
    const productImage = product.images?.[0] || product.image_url || '/placeholder.png';
    const price = product.price ? formatPrice(product.price) : null;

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

    const shareTargets = [
        {
            name: 'WhatsApp',
            icon: <WhatsAppIcon className="size-6 text-white" />,
            bgColor: 'bg-[#25D366] hover:bg-[#20bd5a]',
            shadowColor: 'shadow-[#25D366]/30',
            onClick: () => {
                recordShare();
                window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(`${shareText}\n${shareUrl}`)}`, '_blank', 'noopener,noreferrer');
            },
        },
        {
            name: 'X',
            icon: <XTwitterIcon className="size-5 text-white" />,
            bgColor: 'bg-black hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200',
            shadowColor: 'shadow-black/20',
            onClick: () => {
                recordShare();
                window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(shareUrl)}`, '_blank', 'noopener,noreferrer');
            },
        },
        {
            name: 'Telegram',
            icon: <TelegramIcon className="size-6 text-white" />,
            bgColor: 'bg-[#229ED9] hover:bg-[#1d8ec3]',
            shadowColor: 'shadow-[#229ED9]/30',
            onClick: () => {
                recordShare();
                window.open(`https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareText)}`, '_blank', 'noopener,noreferrer');
            },
        },
        {
            name: 'Facebook',
            icon: <FacebookIcon className="size-6 text-white" />,
            bgColor: 'bg-[#1877F2] hover:bg-[#1465d0]',
            shadowColor: 'shadow-[#1877F2]/30',
            onClick: () => {
                recordShare();
                window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`, '_blank', 'noopener,noreferrer');
            },
        },
        {
            name: 'LinkedIn',
            icon: <LinkedInIcon className="size-5 text-white" />,
            bgColor: 'bg-[#0A66C2] hover:bg-[#084e96]',
            shadowColor: 'shadow-[#0A66C2]/30',
            onClick: () => {
                recordShare();
                window.open(`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl)}`, '_blank', 'noopener,noreferrer');
            },
        },
        {
            name: 'Email',
            icon: <DynamicLucideIcon name="mail" size={22} className="text-white" aria-hidden="true" />,
            bgColor: 'bg-amber-600 hover:bg-amber-700',
            shadowColor: 'shadow-amber-600/30',
            onClick: () => {
                recordShare();
                window.location.href = `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(`${shareText}\n\nCheck it out here: ${shareUrl}`)}`;
            },
        },
    ];

    const hasNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

    return (
        <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-md transition-all duration-200 animate-in fade-in"
            onClick={onClose}
            role="dialog"
            aria-modal="true"
            aria-labelledby="share-modal-title"
        >
            <div
                className="w-full sm:max-w-md bg-white dark:bg-[#1c2024] rounded-t-[32px] sm:rounded-3xl shadow-[0_25px_60px_-15px_rgba(0,0,0,0.3)] border border-black/5 dark:border-white/10 p-6 space-y-5 transition-all animate-in slide-in-from-bottom-8 sm:slide-in-from-bottom-3 duration-300"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Drag Handle Indicator on Mobile */}
                <div className="w-12 h-1.5 bg-gray-300 dark:bg-gray-700 rounded-full mx-auto sm:hidden -mt-1 mb-2" />

                {/* Header */}
                <div className="flex items-center justify-between">
                    <div>
                        <h3 id="share-modal-title" className="text-lg font-bold text-gray-900 dark:text-white tracking-tight">
                            Share Listing
                        </h3>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                            Share this item with friends or your campus network
                        </p>
                    </div>
                    <button
                        onClick={onClose}
                        aria-label="Close modal"
                        className="size-9 flex items-center justify-center rounded-full text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
                    >
                        <DynamicLucideIcon name="close" size={18} aria-hidden="true" />
                    </button>
                </div>

                {/* Mini Product Card Preview */}
                <div className="flex items-center gap-3.5 p-3 rounded-2xl bg-gray-50 dark:bg-[#252a30] border border-gray-100 dark:border-gray-800">
                    <div className="relative size-14 rounded-xl overflow-hidden bg-gray-200 dark:bg-gray-700 shrink-0">
                        <Image
                            src={productImage}
                            alt={product.title}
                            fill
                            className="object-cover"
                            sizes="56px"
                        />
                    </div>
                    <div className="flex-1 min-w-0">
                        <h4 className="text-sm font-bold text-gray-900 dark:text-white truncate">
                            {toSentenceCase(product.title)}
                        </h4>
                        {price && (
                            <p className="text-xs font-extrabold text-primary tracking-tight mt-0.5">
                                ₵{price}
                            </p>
                        )}
                        <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate mt-0.5">
                            {product.category || 'KART Marketplace'}
                        </p>
                    </div>
                </div>

                {/* Social Share Grid */}
                <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500 block mb-3">
                        Share Via
                    </span>
                    <div className="grid grid-cols-4 sm:grid-cols-6 gap-3">
                        {shareTargets.map((target) => (
                            <button
                                key={target.name}
                                onClick={target.onClick}
                                className="flex flex-col items-center gap-1.5 group focus:outline-none"
                                title={`Share on ${target.name}`}
                            >
                                <div
                                    className={`size-12 rounded-2xl ${target.bgColor} ${target.shadowColor} shadow-md flex items-center justify-center group-hover:scale-105 active:scale-95 transition-transform duration-150`}
                                >
                                    {target.icon}
                                </div>
                                <span className="text-[11px] font-semibold text-gray-700 dark:text-gray-300 group-hover:text-primary transition-colors">
                                    {target.name}
                                </span>
                            </button>
                        ))}
                    </div>
                </div>

                {/* Native OS Share Button if available */}
                {hasNativeShare && (
                    <button
                        onClick={handleNativeShare}
                        className="w-full py-2.5 px-4 rounded-xl bg-gray-100 hover:bg-gray-200 dark:bg-[#252a30] dark:hover:bg-[#2e343b] text-gray-800 dark:text-gray-200 text-xs font-bold transition-all flex items-center justify-center gap-2 active:scale-[0.99]"
                    >
                        <DynamicLucideIcon name="share" size={16} aria-hidden="true" />
                        <span>More system share options...</span>
                    </button>
                )}

                {/* Copy Link Input Bar */}
                <div className="pt-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500 block mb-2">
                        Or copy link
                    </span>
                    <div className="flex items-center gap-2 p-1.5 pl-3.5 bg-gray-100 dark:bg-[#121619] rounded-2xl border border-gray-200 dark:border-gray-800 focus-within:border-primary transition-colors">
                        <DynamicLucideIcon name="link" size={16} className="text-gray-400 shrink-0" aria-hidden="true" />
                        <input
                            type="text"
                            readOnly
                            value={shareUrl}
                            className="flex-1 bg-transparent text-xs text-gray-700 dark:text-gray-300 truncate outline-none select-all font-mono"
                        />
                        <button
                            onClick={handleCopy}
                            className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shrink-0 shadow-sm active:scale-95 ${
                                copied
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-primary hover:bg-primary-dark text-white'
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
