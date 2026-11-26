'use client';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import GoogleSignInButton from '@/components/GoogleSignInButton';
import Image from 'next/image';
import Link from 'next/link';
import { login, resendConfirmationEmail } from '../auth/actions';
import { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { mutate as globalMutate } from 'swr';
import { Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import { syncSessionUserId } from '@/app/hooks/useSessionUserId';

function LoginForm() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const next = searchParams.get('next') || searchParams.get('returnUrl');
    const paramEmail = searchParams.get('email');
    const paramError = searchParams.get('error');
    const paramErrorDesc = searchParams.get('error_description');
    const paramMessage = searchParams.get('message') || searchParams.get('info');

    function getInitialError(paramError, paramErrorDesc) {
        if (!paramError && !paramErrorDesc) return null;
        const rawError = paramErrorDesc || paramError;
        if (rawError === 'unauthorized' || rawError === 'Unauthorized') {
            return 'Please log in to access this page.';
        } else if (rawError === 'SessionExpired' || rawError === 'session_expired') {
            return 'Your session has expired. Please log in again.';
        } else if (rawError === 'missing_code') {
            return 'The authentication link was invalid or has already been used. Please try logging in below.';
        } else if (rawError === 'banned') {
            return 'This account has been suspended. Please contact support.';
        }
        return rawError;
    }

    // Password login state
    const [email, setEmail] = useState(paramEmail || '');
    const [password, setPassword] = useState('');
    const [error, setError] = useState(() => getInitialError(paramError, paramErrorDesc));
    const [infoMessage, setInfoMessage] = useState(() => paramMessage || null);
    const [emailNotConfirmed, setEmailNotConfirmed] = useState(false);
    const [unconfirmedEmail, setUnconfirmedEmail] = useState('');
    const [resendStatus, setResendStatus] = useState(null);
    const [resendLoading, setResendLoading] = useState(false);
    const [resendCooldown, setResendCooldown] = useState(0);
    const [loading, setLoading] = useState(false);
    const [googleLoading, setGoogleLoading] = useState(false);
    const [redirecting, setRedirecting] = useState(false);
    const [creatingAccount, setCreatingAccount] = useState(false);
    const [showPassword, setShowPassword] = useState(false);

    useEffect(() => {
        if (resendCooldown <= 0) return;
        const timer = setTimeout(() => {
            setResendCooldown(resendCooldown - 1);
        }, 1000);
        return () => clearTimeout(timer);
    }, [resendCooldown]);

    async function handlePasswordSubmit(e) {
        e.preventDefault();
        setError(null);
        setInfoMessage(null);
        setEmailNotConfirmed(false);
        setResendStatus(null);

        const cleanEmail = email.trim().toLowerCase();
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

        if (!cleanEmail) {
            setError('Please enter your email address.');
            return;
        }

        if (!emailRegex.test(cleanEmail)) {
            setError('Please enter a valid email address (e.g. student@campus.edu).');
            return;
        }

        if (!password) {
            setError('Please enter your password.');
            return;
        }

        if (password.length < 6) {
            setError('Password must be at least 6 characters.');
            return;
        }

        setLoading(true);
        const formData = new FormData();
        formData.append('email', cleanEmail);
        formData.append('password', password);
        if (next) {
            formData.append('next', next);
        }

        const result = await login(formData);
        if (result?.error) {
            setError(result.error);
            setLoading(false);
            if (result?.emailNotConfirmed) {
                setEmailNotConfirmed(true);
                setUnconfirmedEmail(result.email || cleanEmail);
            }
        } else {
            // Sync client auth store + navbar SWR before navigating so protected pages never bounce back to /login
            setRedirecting(true);
            syncSessionUserId(result?.userId);
            if (typeof document !== 'undefined') {
                document.documentElement.classList.add('has-session');
            }
            globalMutate('layout-user');
            router.replace(result?.redirectTo || '/');
            router.refresh();
        }
    }

    async function handleResendConfirmation() {
        if (resendCooldown > 0 || !unconfirmedEmail) return;
        setResendLoading(true);
        setResendStatus(null);
        const formData = new FormData();
        formData.append('email', unconfirmedEmail.trim().toLowerCase());
        const result = await resendConfirmationEmail(formData);
        setResendLoading(false);
        if (result?.error) {
            setResendStatus({ type: 'error', message: result.error });
        } else {
            setResendStatus({ type: 'success', message: 'A new confirmation email has been sent! Please check your inbox and spam folder.' });
            setResendCooldown(60);
        }
    }

    const isBusy = loading || redirecting || creatingAccount || googleLoading;

    return (
        <main className="bg-white sm:bg-slate-50/70 dark:bg-[#242428] dark:sm:bg-[#1e1e22] min-h-screen flex flex-col items-center justify-center p-6 antialiased">
            <div className="w-full max-w-[400px] sm:max-w-[460px] flex flex-col items-stretch space-y-7 font-display sm:bg-white sm:dark:bg-[#242428] sm:p-8 sm:rounded-3xl sm:border sm:border-gray-100 sm:dark:border-gray-800 sm:shadow-xl">
                {/* TopAppBar / Logo Section */}
                <div className="flex flex-col items-center space-y-2">
                    <div className="w-[110px] h-[110px] mb-1 relative">
                        <Image 
                            src="/logo.png" 
                            alt="KART Logo" 
                            fill
                            className="object-contain"
                            priority
                        />
                    </div>
                </div>

                {/* Headline Text */}
                <div className="text-center">
                    <h1 className="text-[#24282D] dark:text-white text-2xl font-bold leading-tight">Welcome back</h1>
                    <p className="text-[#4f8596] mt-1.5 text-sm">
                        Log in to browse the marketplace
                    </p>
                </div>

                {/* Form Section */}
                <div className="flex flex-col space-y-5">
                    {infoMessage && (
                        <div className="bg-sky-50 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-300 p-3.5 rounded-xl text-sm font-medium flex items-center gap-2.5 animate-in fade-in">
                            <CheckCircle2 className="size-4 shrink-0 text-[#1daddd]" />
                            <span>{infoMessage}</span>
                        </div>
                    )}

                    {error && (
                        <div className="bg-red-50 dark:bg-red-900/10 border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 p-3.5 rounded-xl text-sm font-medium flex flex-col space-y-2 animate-in fade-in">
                            <div className="flex items-start gap-2.5 text-left">
                                <AlertCircle className="size-4 shrink-0 text-red-500 mt-0.5" />
                                <span className="flex-1">{error}</span>
                            </div>
                            {emailNotConfirmed && (
                                <div className="pt-1 pl-6 text-left">
                                    <button
                                        type="button"
                                        onClick={handleResendConfirmation}
                                        disabled={resendLoading || resendCooldown > 0}
                                        className="text-xs text-[#1daddd] underline font-semibold hover:text-[#1a9cc7] transition-colors disabled:opacity-50"
                                    >
                                        {resendLoading ? 'Sending link...' : resendCooldown > 0 ? `Resend link in ${resendCooldown}s` : 'Resend confirmation link'}
                                    </button>
                                </div>
                            )}
                        </div>
                    )}

                    {resendStatus && (
                        <div className={`p-3 rounded-xl text-xs text-center font-medium ${resendStatus.type === 'error' ? 'bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800' : 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800'}`}>
                            {resendStatus.message}
                        </div>
                    )}

                    {/* Google Sign-In */}
                    <GoogleSignInButton
                        next={next}
                        label="Continue with Google"
                        disabled={isBusy}
                        onStart={() => {
                            setError(null);
                            setInfoMessage(null);
                            setEmailNotConfirmed(false);
                            setResendStatus(null);
                            setGoogleLoading(true);
                        }}
                        onError={(message) => {
                            setGoogleLoading(false);
                            setError(message);
                        }}
                    />

                    <div className="flex items-center">
                        <div className="flex-grow h-px bg-[#d0e1e6] dark:bg-gray-700" />
                        <span className="px-4 text-[#4f8596] text-xs font-semibold tracking-wider uppercase">or</span>
                        <div className="flex-grow h-px bg-[#d0e1e6] dark:bg-gray-700" />
                    </div>

                    {/* Email & Password Form */}
                    <form onSubmit={handlePasswordSubmit} className="flex flex-col space-y-5">
                        {/* Email Field */}
                        <div className="flex flex-col space-y-2">
                            <label className="text-[#24282D] dark:text-gray-300 text-sm font-semibold px-1">Email Address</label>
                            <div className="relative flex items-center bg-white dark:bg-[#111d21] border border-[#d0e1e6] dark:border-gray-700 rounded-xl transition-all duration-200 shadow-sm focus-within:border-[#1daddd] focus-within:ring-4 focus-within:ring-[#1daddd]/10">
                                <DynamicLucideIcon name="alternate_email" className="ml-4 text-[#4f8596] text-[20px]" />
                                <input 
                                    className="w-full bg-transparent border-none focus:ring-0 h-14 text-[#24282D] dark:text-white placeholder:text-[#4f8596]/60 text-base px-3" 
                                    placeholder="e.g. student@campus.edu" 
                                    type="email"
                                    name="email"
                                    autoComplete="email"
                                    required
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                />
                            </div>
                        </div>

                        {/* Password Field */}
                        <div className="flex flex-col space-y-2">
                            <label className="text-[#24282D] dark:text-gray-300 text-sm font-semibold px-1">Password</label>
                            <div className="relative flex items-center bg-white dark:bg-[#111d21] border border-[#d0e1e6] dark:border-gray-700 rounded-xl transition-all duration-200 shadow-sm focus-within:border-[#1daddd] focus-within:ring-4 focus-within:ring-[#1daddd]/10">
                                <DynamicLucideIcon name="lock" className="ml-4 text-[#4f8596] text-[20px]" />
                                <input 
                                    className="w-full bg-transparent border-none focus:ring-0 h-14 text-[#24282D] dark:text-white placeholder:text-[#4f8596]/60 text-base px-3" 
                                    placeholder="••••••••" 
                                    type={showPassword ? "text" : "password"}
                                    name="password"
                                    autoComplete="current-password"
                                    required
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                />
                                <button 
                                    type="button"
                                    onClick={() => setShowPassword(!showPassword)}
                                    className="mr-4 text-[#4f8596] hover:text-[#1daddd] transition-colors"
                                >
                                    <DynamicLucideIcon name={showPassword ? 'visibility_off' : 'visibility'} className="text-[20px]" />
                                </button>
                            </div>
                            <div className="flex justify-end">
                                <Link className="text-[#1daddd] text-sm font-medium hover:underline pt-1" href="/forgot-password">Forgot Password?</Link>
                            </div>
                        </div>

                        {/* Action Buttons */}
                        <div className="pt-4 flex flex-col space-y-4">
                            <button 
                                type="submit" 
                                disabled={isBusy}
                                className="w-full btn-primary h-14 text-lg flex items-center justify-center gap-2"
                            >
                                {redirecting ? (
                                    <>
                                        <Loader2 className="animate-spin h-5 w-5" />
                                        Redirecting...
                                    </>
                                ) : loading ? (
                                    <>
                                        <Loader2 className="animate-spin h-5 w-5" />
                                        Logging in...
                                    </>
                                ) : (
                                    'Log In'
                                )}
                            </button>

                            <Link 
                                href={next ? `/signup?next=${encodeURIComponent(next)}` : '/signup'}
                                onClick={() => setCreatingAccount(true)}
                                className={`bg-[#24282D] dark:bg-white/10 hover:bg-[#24282D]/90 text-white font-bold py-4 rounded-xl transition-all active:scale-[0.98] text-base flex items-center justify-center gap-2 ${isBusy ? 'pointer-events-none opacity-50' : ''}`}
                            >
                                {creatingAccount ? (
                                    <Loader2 className="animate-spin h-5 w-5" />
                                ) : (
                                    <DynamicLucideIcon name="person_add" className="text-[20px]" />
                                )}
                                Create an Account
                            </Link>
                        </div>
                    </form>
                </div>

                {/* Secondary Meta Text / Footer */}
                <footer className="pt-2">
                    <p className="text-[#4f8596] text-sm text-center px-8">
                        By logging in, you agree to our 
                        <Link className="font-semibold underline ml-1" href="/terms">Terms of Service</Link> and 
                        <Link className="font-semibold underline ml-1" href="/privacy">Privacy Policy</Link>.
                    </p>
                </footer>
            </div>
        </main>
    );
}

export default function Login() {
    return (
        <Suspense fallback={<div className="min-h-screen flex items-center justify-center">Loading...</div>}>
            <LoginForm />
        </Suspense>
    );
}
