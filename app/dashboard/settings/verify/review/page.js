'use client';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';

const GHANA_CARD_PIN_RE = /^GHA-\d{9}-\d$/;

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

    const handlePinChange = (e) => {
        const raw = e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 15);
        setPinNumber(raw);
        setError('');
    };

    const handleSubmit = async (e) => {
        if (e) e.preventDefault();
        const normalizedPin = pinNumber.trim().toUpperCase();

        if (!GHANA_CARD_PIN_RE.test(normalizedPin)) {
            setError('Enter a valid Ghana Card number (format: GHA-XXXXXXXXX-X).');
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

            setError(data?.error || 'Verification failed. Please check your Ghana Card number and try again.');
        } catch (err) {
            console.error('KYC verification error:', err);
            setError('Network error while contacting the verification service. Please try again.');
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div className="bg-white dark:bg-[#242428] font-display text-[#111617] dark:text-gray-100 antialiased min-h-screen flex flex-col items-center pt-0 sm:pt-6 sm:px-4 transition-colors duration-200">
            <form
                onSubmit={handleSubmit}
                className="flex flex-col min-h-screen sm:min-h-0 w-full max-w-xl bg-white dark:bg-[#1a1d23] sm:border sm:border-gray-100 dark:sm:border-gray-800 sm:shadow-xl relative sm:rounded-3xl overflow-hidden overflow-y-auto no-scrollbar"
            >
                <div className="flex-1 pb-8">
                    {/* Header Banner */}
                    <div className="px-5 pt-6 pb-2">
                        <div className="flex items-center gap-2 mb-1">
                            <span className="px-2.5 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-black uppercase tracking-wider">Instant NIA Verification</span>
                        </div>
                        <h2 className="text-[#111617] dark:text-white tracking-tight text-2xl font-black leading-tight">Confirm Your Ghana Card</h2>
                        <p className="text-[#647e87] dark:text-gray-400 text-xs font-normal leading-relaxed mt-1">
                            Enter your Ghana Card number below. We will match your live selfie directly against the National Identification Authority (NIA).
                        </p>
                    </div>

                    {/* Face Selfie Preview Card */}
                    <div className="px-5 pt-4">
                        <div className="bg-white dark:bg-[#23272e] rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm overflow-hidden flex flex-col">
                            <div className="p-3 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
                                <div className="flex items-center gap-2 min-w-0">
                                    <DynamicLucideIcon name="user_check" className="text-primary text-sm shrink-0" />
                                    <span className="text-[11px] font-black uppercase tracking-wider text-[#647e87] dark:text-gray-400 truncate">Live Selfie</span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => router.push('/dashboard/settings/verify/face-capture')}
                                    disabled={isSubmitting}
                                    className="text-[10px] font-black text-primary hover:underline uppercase tracking-wider disabled:opacity-50"
                                >
                                    Retake
                                </button>
                            </div>
                            <div className="p-3 flex items-center justify-center">
                                <div className="w-full max-w-[260px] aspect-[4/3] rounded-xl overflow-hidden bg-gray-100 dark:bg-gray-800 flex items-center justify-center relative shadow-inner border border-primary/20">
                                    {capturedFaceImage ? (
                                        <img
                                            src={capturedFaceImage}
                                            alt="Captured Face Selfie"
                                            className="w-full h-full object-cover"
                                        />
                                    ) : (
                                        <DynamicLucideIcon name="image_not_supported" className="text-gray-400 text-2xl" />
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Ghana Card Number Input */}
                    <div className="px-5 pt-6 space-y-2">
                        <label
                            htmlFor="ghana-card-pin"
                            className="block text-xs font-black uppercase tracking-wider text-[#647e87] dark:text-gray-400"
                        >
                            Ghana Card Number
                        </label>
                        <div className="flex items-center gap-3.5 bg-white dark:bg-[#23272e] px-4 min-h-[64px] py-2 rounded-xl border border-gray-100 dark:border-gray-800 shadow-sm">
                            <div className="text-primary flex items-center justify-center rounded-xl bg-primary/10 shrink-0 size-10 shadow-sm">
                                <DynamicLucideIcon name="credit_card" className="text-lg" />
                            </div>
                            <input
                                id="ghana-card-pin"
                                type="text"
                                name="pinNumber"
                                value={pinNumber}
                                onChange={handlePinChange}
                                disabled={isSubmitting}
                                placeholder="GHA-123456789-0"
                                autoComplete="off"
                                className={`bg-gray-50 dark:bg-[#1a1d23] border ${error && !GHANA_CARD_PIN_RE.test(pinNumber.trim()) ? 'border-red-500 focus:ring-red-500' : 'border-gray-200 dark:border-gray-700 focus:ring-primary'} rounded-lg px-3 py-2 text-base font-bold tracking-wider text-[#111617] dark:text-white focus:outline-none focus:ring-2 w-full`}
                            />
                        </div>
                        <p className="text-[11px] text-[#647e87] dark:text-gray-400">
                            Format: <span className="font-bold">GHA-XXXXXXXXX-X</span> (found on the front of your Ghana Card).
                        </p>
                    </div>

                    {/* Privacy Note */}
                    <div className="px-4 py-3.5 flex items-start gap-2.5 bg-primary/5 mx-5 mt-5 rounded-2xl border border-primary/10 shadow-sm">
                        <DynamicLucideIcon name="verified_user" className="text-primary text-lg shrink-0 mt-0.5" />
                        <p className="text-primary text-xs font-bold leading-relaxed">
                            Your selfie is sent securely to NIA for real-time verification and is never stored.
                        </p>
                    </div>
                </div>

                {/* Bottom Actions */}
                <div className="p-4 bg-white dark:bg-[#1a1d23] border-t border-gray-100 dark:border-gray-800 flex flex-col gap-2.5">
                    {error && (
                        <div className="text-red-500 text-xs font-bold flex items-start gap-2 py-3 px-4 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/30 rounded-xl animate-in fade-in duration-200">
                            <DynamicLucideIcon name="warning" className="text-sm text-red-500 shrink-0 mt-0.5" />
                            <span>{error}</span>
                        </div>
                    )}
                    <button
                        type="submit"
                        disabled={isSubmitting || !pinNumber.trim()}
                        className={`w-full h-14 rounded-2xl font-black text-base active:scale-[0.98] transition-all flex items-center justify-center gap-2 shadow-lg ${(isSubmitting || !pinNumber.trim()) ? 'bg-gray-300 dark:bg-gray-700 text-gray-500 cursor-not-allowed' : 'bg-primary text-white hover:bg-[#159ac6] shadow-primary/25'}`}
                    >
                        {isSubmitting ? (
                            <>
                                <div className="size-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                                <span>Verifying with NIA...</span>
                            </>
                        ) : (
                            <>
                                <span>Verify Ghana Card</span>
                                <DynamicLucideIcon name="arrow_forward" />
                            </>
                        )}
                    </button>
                    <button
                        type="button"
                        onClick={() => router.push('/dashboard/settings/verify/face-capture')}
                        disabled={isSubmitting}
                        className="w-full h-12 bg-gray-100 dark:bg-[#23272e] text-[#111617] dark:text-white rounded-xl font-bold text-xs hover:bg-gray-200 dark:hover:bg-gray-700 active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                        <DynamicLucideIcon name="photo_camera" className="text-base" />
                        <span>Retake Live Selfie</span>
                    </button>
                </div>
            </form>
        </div>
    );
}
