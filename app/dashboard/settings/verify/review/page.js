'use client';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';

const GHANA_CARD_PIN_RE = /^GHA-\d{9}-\d$/;

function formatGhanaCardInput(raw) {
    const cleaned = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const digits = cleaned.startsWith('GHA') ? cleaned.slice(3) : cleaned.replace(/[A-Z]/g, '');
    const capped = digits.slice(0, 10);
    if (!capped) {
        return cleaned.startsWith('G') ? cleaned.slice(0, 3) : '';
    }
    if (capped.length <= 9) {
        return `GHA-${capped}`;
    }
    return `GHA-${capped.slice(0, 9)}-${capped.slice(9)}`;
}

export default function IDReviewPage() {
    const router = useRouter();
    const supabase = createClient();
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [capturedFaceImage, setCapturedFaceImage] = useState(null);
    const [pinNumber, setPinNumber] = useState('');
    const [error, setError] = useState('');

    useEffect(() => {
        const checkStatus = async () => {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) {
                router.push('/login');
                return;
            }

            const [profileRes, requestRes] = await Promise.all([
                supabase
                    .from('profiles')
                    .select('is_verified, verification_status')
                    .eq('id', user.id)
                    .maybeSingle(),
                supabase
                    .from('verification_requests')
                    .select('status')
                    .eq('user_id', user.id)
                    .order('created_at', { ascending: false })
                    .limit(1)
            ]);

            const profile = profileRes.data;
            const isVerified = profile?.is_verified || profile?.verification_status === 'Approved';
            const hasPending = requestRes.data && requestRes.data[0]?.status === 'Pending';

            if (isVerified || hasPending) {
                router.push('/dashboard/settings/verify');
            }
        };
        checkStatus();
    }, [router, supabase]);

    useEffect(() => {
        const storedFace = sessionStorage.getItem('capturedFaceImage');
        if (!storedFace) {
            router.replace('/dashboard/settings/verify/face-capture');
            return;
        }
        setCapturedFaceImage(storedFace);
    }, [router]);

    const isPinValid = GHANA_CARD_PIN_RE.test(pinNumber.trim());

    const handlePinChange = (e) => {
        setPinNumber(formatGhanaCardInput(e.target.value));
        if (error) setError('');
    };

    const handleSubmit = async (e) => {
        if (e) e.preventDefault();
        const normalizedPin = pinNumber.trim().toUpperCase();

        if (!GHANA_CARD_PIN_RE.test(normalizedPin)) {
            setError('Enter all 10 digits of your Ghana Card number (GHA-XXXXXXXXX-X).');
            return;
        }
        if (!capturedFaceImage || isSubmitting) return;

        setIsSubmitting(true);
        setError('');
        try {
            const response = await fetch('/api/verification/kyc', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    pinNumber: normalizedPin,
                    image: capturedFaceImage,
                }),
            });

            const data = await response.json().catch(() => ({}));

            if (response.ok && data?.verified) {
                if (data.person) {
                    sessionStorage.setItem('kycVerifiedPerson', JSON.stringify(data.person));
                }
                sessionStorage.removeItem('capturedIDImage');
                sessionStorage.removeItem('capturedFaceImage');
                router.push('/dashboard/settings/verify/success?instant=true');
                return;
            }

            setError(data?.error || 'Verification did not match. Check your card number or retake your selfie in brighter light.');
        } catch (err) {
            console.error('KYC verification error:', err);
            setError('Could not reach the verification service. Check your connection and try again.');
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div className="min-h-dvh bg-[#f7f8f9] dark:bg-[#16181c] text-[#111617] dark:text-[#f2f4f5] font-display antialiased flex flex-col">
            {/* Minimal Top Bar */}
            <header className="w-full max-w-2xl mx-auto px-5 pt-5 pb-2 flex items-center justify-between">
                <button
                    type="button"
                    onClick={() => router.push('/dashboard/settings/verify/face-capture')}
                    disabled={isSubmitting}
                    className="kyc-press inline-flex items-center gap-1.5 text-sm font-semibold text-[#55646b] dark:text-[#9aa5ab] disabled:opacity-40"
                >
                    <DynamicLucideIcon name="arrow_back" className="text-base" />
                    <span>Retake selfie</span>
                </button>
                <span className="text-xs font-semibold tabular-nums text-[#6d7c83] dark:text-[#869197]">
                    Step 3 of 3
                </span>
            </header>

            <main className="flex-1 w-full max-w-2xl mx-auto px-5 pt-4 pb-10 flex flex-col justify-center">
                <form
                    onSubmit={handleSubmit}
                    className="w-full bg-white dark:bg-[#1d2026] border border-[#e6eaec] dark:border-[#2a2f38] rounded-3xl p-6 sm:p-8 shadow-[0_1px_2px_rgba(16,24,25,0.04),0_12px_32px_-16px_rgba(16,24,25,0.08)] dark:shadow-none"
                >
                    {/* Header */}
                    <div className="kyc-enter kyc-d0">
                        <h1 className="text-2xl sm:text-[28px] font-bold tracking-[-0.02em] text-[#101819] dark:text-white leading-tight">
                            Verify with your Ghana Card
                        </h1>
                        <p className="mt-2 text-sm text-[#5c6c73] dark:text-[#98a3a9] leading-relaxed">
                            Enter your card number to match your live selfie against the National Identification Authority.
                        </p>
                    </div>

                    {/* Core Content: Selfie + PIN */}
                    <div className="mt-7 grid grid-cols-1 sm:grid-cols-[148px_1fr] gap-6 items-start kyc-enter kyc-d1">
                        {/* Selfie Frame */}
                        <div className="flex sm:flex-col items-center sm:items-stretch gap-4 sm:gap-2.5">
                            <div className="relative w-24 h-28 sm:w-full sm:h-[184px] rounded-2xl overflow-hidden bg-[#eef1f3] dark:bg-[#262b34] border border-[#e2e7ea] dark:border-[#323844] shrink-0">
                                {capturedFaceImage ? (
                                    <img
                                        src={capturedFaceImage}
                                        alt="Your live selfie"
                                        className="w-full h-full object-cover"
                                    />
                                ) : (
                                    <div className="w-full h-full flex items-center justify-center text-[#94a3a9]">
                                        <DynamicLucideIcon name="person" className="text-2xl" />
                                    </div>
                                )}
                                {isSubmitting && (
                                    <div
                                        aria-hidden="true"
                                        className="kyc-scan-veil absolute inset-0 bg-[#101819]/35 flex items-center justify-center"
                                    >
                                        <div className="size-6 border-2 border-white/35 border-t-white rounded-full animate-spin" />
                                    </div>
                                )}
                            </div>
                            <div className="sm:text-center">
                                <p className="text-xs font-semibold text-[#101819] dark:text-white">Live selfie</p>
                                <button
                                    type="button"
                                    onClick={() => router.push('/dashboard/settings/verify/face-capture')}
                                    disabled={isSubmitting}
                                    className="kyc-link mt-0.5 text-xs font-semibold text-primary disabled:opacity-40"
                                >
                                    Retake photo
                                </button>
                            </div>
                        </div>

                        {/* Ghana Card Number Field */}
                        <div className="flex flex-col">
                            <div className="flex items-baseline justify-between mb-2">
                                <label
                                    htmlFor="ghana-card-pin"
                                    className="text-xs font-semibold text-[#3f4d54] dark:text-[#b8c2c8]"
                                >
                                    Ghana Card number
                                </label>
                                {isPinValid && (
                                    <span className="kyc-badge-in inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                                        <DynamicLucideIcon name="check_circle" className="text-sm" />
                                        Valid format
                                    </span>
                                )}
                            </div>

                            <input
                                id="ghana-card-pin"
                                type="text"
                                name="pinNumber"
                                inputMode="text"
                                value={pinNumber}
                                onChange={handlePinChange}
                                disabled={isSubmitting}
                                placeholder="GHA-123456789-0"
                                autoComplete="off"
                                autoFocus
                                aria-invalid={Boolean(error && !isPinValid)}
                                className={`kyc-input w-full h-14 px-4 rounded-2xl font-mono tabular-nums text-lg sm:text-xl font-bold tracking-[0.06em] border-2 outline-none ${
                                    error && !isPinValid
                                        ? 'border-red-400 dark:border-red-500/70 bg-red-50/40 dark:bg-red-950/20 text-[#101819] dark:text-white'
                                        : isPinValid
                                        ? 'border-primary bg-white dark:bg-[#16191f] text-[#101819] dark:text-white'
                                        : 'border-[#dde3e6] dark:border-[#323844] bg-[#f9fafb] dark:bg-[#16191f] text-[#101819] dark:text-white focus:border-primary focus:bg-white dark:focus:bg-[#16191f]'
                                } placeholder:text-[#a4b0b6] dark:placeholder:text-[#556068] placeholder:font-normal disabled:opacity-60`}
                            />

                            <p className="mt-2.5 text-xs text-[#64747b] dark:text-[#8c979e] leading-relaxed">
                                Type the 10 digits on the front of your card — we&apos;ll add <span className="font-mono font-semibold text-[#3f4d54] dark:text-[#c7d0d5]">GHA-</span> automatically.
                            </p>

                            {/* Inline Error */}
                            {error && (
                                <div
                                    role="alert"
                                    className="kyc-alert-in mt-4 flex items-start gap-2.5 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50/80 dark:bg-red-950/30 px-3.5 py-3 text-xs font-medium text-red-700 dark:text-red-300 leading-relaxed"
                                >
                                    <DynamicLucideIcon name="error" className="text-base text-red-500 shrink-0 mt-0.5" />
                                    <span>{error}</span>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Primary Action */}
                    <div className="mt-8 pt-6 border-t border-[#edf0f2] dark:border-[#282d36] kyc-enter kyc-d2">
                        <button
                            type="submit"
                            disabled={isSubmitting || !isPinValid}
                            className={`kyc-btn kyc-press w-full h-14 rounded-2xl font-bold text-base flex items-center justify-center gap-2.5 ${
                                isSubmitting || !isPinValid
                                    ? 'bg-[#e6eaec] dark:bg-[#2a2f38] text-[#8a979e] dark:text-[#66717a] cursor-not-allowed'
                                    : 'bg-primary text-white shadow-[0_8px_20px_-8px_rgba(29,173,221,0.55)]'
                            }`}
                        >
                            {isSubmitting ? (
                                <>
                                    <span className="size-4 border-2 border-white/35 border-t-white rounded-full animate-spin" />
                                    <span>Checking with NIA...</span>
                                </>
                            ) : (
                                <>
                                    <span>Verify Ghana Card</span>
                                    <DynamicLucideIcon name="arrow_forward" className="text-lg" />
                                </>
                            )}
                        </button>

                        <p className="mt-3.5 text-center text-xs text-[#6d7c83] dark:text-[#869197] flex items-center justify-center gap-1.5">
                            <DynamicLucideIcon name="lock" className="text-sm text-[#7f8f96]" />
                            <span>Matched live against NIA. Your selfie is never stored.</span>
                        </p>
                    </div>
                </form>
            </main>

            <style jsx>{`
                .kyc-enter {
                    animation: kycReveal 220ms cubic-bezier(0.23, 1, 0.32, 1) both;
                }
                .kyc-d0 { animation-delay: 0ms; }
                .kyc-d1 { animation-delay: 45ms; }
                .kyc-d2 { animation-delay: 90ms; }

                .kyc-badge-in {
                    animation: kycPop 180ms cubic-bezier(0.23, 1, 0.32, 1) both;
                }
                .kyc-alert-in {
                    animation: kycAlert 180ms cubic-bezier(0.23, 1, 0.32, 1) both;
                }
                .kyc-scan-veil {
                    animation: kycFade 160ms cubic-bezier(0.23, 1, 0.32, 1) both;
                }

                .kyc-input {
                    transition: border-color 160ms ease, background-color 160ms ease, box-shadow 160ms ease;
                }
                .kyc-input:focus {
                    box-shadow: 0 0 0 4px rgba(29, 173, 221, 0.14);
                }

                .kyc-btn {
                    transition: background-color 160ms ease, opacity 160ms ease, transform 140ms cubic-bezier(0.23, 1, 0.32, 1);
                }
                .kyc-press:not(:disabled):active {
                    transform: scale(0.985);
                }
                .kyc-link {
                    transition: opacity 140ms ease;
                }

                @media (hover: hover) and (pointer: fine) {
                    .kyc-btn:not(:disabled):hover {
                        filter: brightness(0.95);
                    }
                    .kyc-link:not(:disabled):hover {
                        opacity: 0.75;
                    }
                }

                @keyframes kycReveal {
                    from {
                        opacity: 0;
                        transform: translateY(8px);
                    }
                    to {
                        opacity: 1;
                        transform: translateY(0);
                    }
                }
                @keyframes kycPop {
                    from {
                        opacity: 0;
                        transform: scale(0.94);
                    }
                    to {
                        opacity: 1;
                        transform: scale(1);
                    }
                }
                @keyframes kycAlert {
                    from {
                        opacity: 0;
                        transform: translateY(-4px);
                    }
                    to {
                        opacity: 1;
                        transform: translateY(0);
                    }
                }
                @keyframes kycFade {
                    from { opacity: 0; }
                    to { opacity: 1; }
                }

                @media (prefers-reduced-motion: reduce) {
                    .kyc-enter,
                    .kyc-badge-in,
                    .kyc-alert-in {
                        animation-name: kycFade;
                        animation-delay: 0ms;
                    }
                    .kyc-press:not(:disabled):active {
                        transform: none;
                    }
                }
            `}</style>
        </div>
    );
}
