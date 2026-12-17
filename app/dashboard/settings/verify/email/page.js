'use client';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import EmptyStateIllustration from '@/components/EmptyStateIllustration';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';

export default function EmailVerificationPage() {
    const router = useRouter();
    const supabase = createClient();
    const [email, setEmail] = useState('');
    const [otp, setOtp] = useState(['', '', '', '', '']);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [resendCooldown, setResendCooldown] = useState(0);

    useEffect(() => {
        let mounted = true;
        const checkStatusAndLoad = async () => {
            const supabase = createClient();
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) {
                if (mounted) router.push('/login');
                return;
            }

            // Check status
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

            if (mounted) {
                const profile = profileRes.data;
                const isVerified = profile?.is_verified || profile?.verification_status === 'Approved';
                const hasPending = requestRes.data && requestRes.data[0]?.status === 'Pending';

                if (isVerified || hasPending) {
                    router.push('/dashboard/settings/verify');
                    return;
                }

                setEmail(user.email);
                
                // Automatically send OTP on mount
                if (resendCooldown === 0) {
                    setLoading(true);
                    setError(null);
                    try {
                        const response = await fetch('/api/auth/send-verification-otp', { method: 'POST' });
                        const data = await response.json();
                        if (!response.ok) {
                            setError(data.error || 'Failed to send verification code');
                        } else {
                            setResendCooldown(60);
                        }
                    } catch {
                        setError('Failed to send verification code');
                    } finally {
                        setLoading(false);
                    }
                }
            }
        };
        checkStatusAndLoad();
        return () => { mounted = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []); // Intentionally empty — runs only on mount to auto-send OTP

    useEffect(() => {
        if (resendCooldown > 0) {
            const timer = setTimeout(() => setResendCooldown(resendCooldown - 1), 1000);
            return () => clearTimeout(timer);
        }
    }, [resendCooldown]);

    const sendOtp = async () => {
        if (resendCooldown > 0) return;
        
        setLoading(true);
        setError(null);
        try {
            const response = await fetch('/api/auth/send-verification-otp', {
                method: 'POST'
            });
            const data = await response.json();
            if (!response.ok) {
                setError(data.error || 'Failed to send verification code');
                if (data.otp) {
                    console.log('Development OTP:', data.otp);
                }
            } else {
                setResendCooldown(60); // 60 seconds cooldown
            }
        } catch (err) {
            setError('Failed to connect to verification service');
        } finally {
            setLoading(false);
        }
    };

    const applyOtpDigits = (rawValue, startIndex = 0) => {
        const digits = String(rawValue || '').replace(/\D/g, '').slice(0, 5);
        if (!digits) return;

        const newOtp = [...otp];
        if (digits.length >= 5) {
            for (let i = 0; i < 5; i++) {
                newOtp[i] = digits[i] || '';
            }
            setOtp(newOtp);
            setError(null);
            document.getElementById('otp-4')?.focus();
            return;
        }

        let cursor = startIndex;
        for (const ch of digits) {
            if (cursor < 5) {
                newOtp[cursor] = ch;
                cursor++;
            }
        }
        setOtp(newOtp);
        setError(null);
        const nextFocus = Math.min(cursor, 4);
        document.getElementById(`otp-${nextFocus}`)?.focus();
    };

    const handleChange = (index, value) => {
        const cleaned = value.replace(/\D/g, '');
        if (cleaned.length > 1) {
            applyOtpDigits(cleaned, cleaned.length >= 5 ? 0 : index);
            return;
        }

        const newOtp = [...otp];
        newOtp[index] = cleaned;
        setOtp(newOtp);
        setError(null);

        if (cleaned && index < 4) {
            document.getElementById(`otp-${index + 1}`)?.focus();
        }
    };

    const handlePaste = (index, e) => {
        e.preventDefault();
        const pasted = e.clipboardData?.getData('text') || '';
        const digits = pasted.replace(/\D/g, '');
        if (!digits) return;
        applyOtpDigits(digits, digits.length >= 5 ? 0 : index);
    };

    const handleKeyDown = (index, e) => {
        if (e.key === 'Backspace' && !otp[index] && index > 0) {
            const prevInput = document.getElementById(`otp-${index - 1}`);
            prevInput?.focus();
        } else if (e.key === 'ArrowLeft' && index > 0) {
            document.getElementById(`otp-${index - 1}`)?.focus();
        } else if (e.key === 'ArrowRight' && index < 4) {
            document.getElementById(`otp-${index + 1}`)?.focus();
        } else if (e.key === 'Enter' && otp.every(Boolean)) {
            handleVerify();
        }
    };

    const handleVerify = async (codeOverride) => {
        setLoading(true);
        setError(null);

        const code = codeOverride || otp.join('');
        if (code.length < 5) {
            setError('Please enter the full 5-digit code.');
            setLoading(false);
            return;
        }

        try {
            const response = await fetch('/api/auth/verify-email', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ otp: code })
            });

            const data = await response.json();

            if (response.ok) {
                router.push('/dashboard/settings/verify/face-capture');
            } else {
                setError(data.error || 'Invalid verification code');
            }
        } catch (err) {
            setError('Failed to verify code');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="bg-white dark:bg-[#242428] font-display text-[#101819] dark:text-gray-100 flex flex-col min-h-dvh lg:min-h-[calc(100dvh-64px)] antialiased transition-colors duration-200">
            <main className="flex-1 flex flex-col items-center justify-center px-6 py-4">
                <div className="w-full max-w-sm text-center animate-in fade-in slide-in-from-bottom-4 duration-700">
                    {/* Icon Container */}
                    <EmptyStateIllustration name="verifyEmail" size="md" className="mx-auto mb-5" priority />

                    {/* Text Content */}
                    <div className="space-y-3 mb-7">
                        <h1 className="text-3xl font-extrabold text-gray-900 dark:text-white tracking-tight">
                            Check your email
                        </h1>
                        <div className="space-y-1">
                            <p className="text-gray-500 dark:text-gray-400 text-base leading-relaxed">
                                We&apos;ve sent a 5-digit verification code to
                            </p>
                            <p className="font-bold text-gray-900 dark:text-white text-lg break-all">
                                {email || 'your email'}
                            </p>
                        </div>
                    </div>

                    {/* Redesigned OTP Inputs */}
                    <div className="mb-7">
                        <div className="grid grid-cols-5 gap-2.5 sm:gap-3 max-w-[340px] mx-auto">
                            {otp.map((digit, index) => (
                                <input
                                    key={index}
                                    id={`otp-${index}`}
                                    type="text"
                                    inputMode="numeric"
                                    pattern="[0-9]*"
                                    autoComplete={index === 0 ? 'one-time-code' : 'off'}
                                    maxLength={5}
                                    value={digit}
                                    onChange={(e) => handleChange(index, e.target.value)}
                                    onPaste={(e) => handlePaste(index, e)}
                                    onKeyDown={(e) => handleKeyDown(index, e)}
                                    onFocus={(e) => e.target.select()}
                                    aria-label={`Verification digit ${index + 1}`}
                                    className={`aspect-square w-full text-center text-2xl sm:text-3xl font-black tabular-nums rounded-2xl border-2 outline-none transition-all duration-200 ${
                                        error
                                            ? 'border-red-400 bg-red-50/40 dark:bg-red-950/20 text-red-600 dark:text-red-400 focus:border-red-500 focus:ring-4 focus:ring-red-500/15'
                                            : digit
                                            ? 'border-primary bg-primary/[0.06] dark:bg-primary/10 text-gray-900 dark:text-white shadow-sm shadow-primary/10 focus:ring-4 focus:ring-primary/15'
                                            : 'border-gray-200 dark:border-gray-700/80 bg-gray-50/80 dark:bg-[#1b2226] text-gray-900 dark:text-white hover:border-gray-300 dark:hover:border-gray-600 focus:border-primary focus:bg-white dark:focus:bg-[#1e292b] focus:ring-4 focus:ring-primary/15'
                                    }`}
                                    placeholder="•"
                                />
                            ))}
                        </div>
                        <p className="mt-3 text-xs font-medium text-gray-400 dark:text-gray-500">
                            Tip: You can paste the 5-digit code directly
                        </p>
                    </div>

                    {error && (
                        <div className="mb-8 animate-in fade-in zoom-in duration-300">
                            <p className="text-red-500 text-sm font-bold bg-red-50 dark:bg-red-900/20 px-5 py-3 rounded-2xl inline-flex items-center gap-2 border border-red-100 dark:border-red-950/30">
                                <DynamicLucideIcon name="error" className="text-base" />
                                {error}
                            </p>
                        </div>
                    )}

                    <div className="space-y-6 w-full">
                        <button
                            onClick={() => handleVerify()}
                            disabled={loading || otp.some(d => !d)}
                            className="w-full h-16 bg-primary hover:bg-[#1c6475] active:scale-[0.98] transition-all duration-300 text-white font-black text-xl rounded-2xl shadow-xl shadow-primary/20 flex items-center justify-center gap-2 disabled:opacity-50 disabled:grayscale disabled:shadow-none"
                        >
                            {loading ? (
                                <div className="size-6 border-4 border-white/30 border-t-white rounded-full animate-spin"></div>
                            ) : (
                                'Verify Account'
                            )}
                        </button>

                        <div className="flex flex-col items-center gap-4">
                            <button 
                                onClick={sendOtp}
                                type="button"
                                disabled={loading || resendCooldown > 0}
                                className="text-[#57858e] dark:text-gray-400 text-sm font-bold hover:text-primary transition-all duration-200 flex items-center gap-2 px-4 py-2 hover:bg-primary/5 rounded-xl disabled:opacity-50"
                            >
                                {resendCooldown > 0 ? (
                                    <>Resend code in <span className="text-primary tabular-nums font-black">{resendCooldown}s</span></>
                                ) : (
                                    <>
                                        <DynamicLucideIcon name="refresh" className="text-sm" />
                                        Didn&apos;t receive a code? Resend
                                    </>
                                )}
                            </button>

                            <button
                                onClick={() => router.push('/dashboard/settings/profile')}
                                className="text-gray-400 dark:text-gray-500 text-xs font-bold hover:text-gray-600 dark:hover:text-gray-300 transition-colors uppercase tracking-widest px-4 py-2"
                            >
                                Change Email Address
                            </button>
                        </div>
                    </div>
                </div>
            </main>
        </div>
    );
}
