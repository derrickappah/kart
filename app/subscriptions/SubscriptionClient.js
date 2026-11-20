'use client';

import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import DashboardShellSkeleton from '@/components/dashboard/DashboardShellSkeleton';
import { useSessionUserId } from '@/app/hooks/useSessionUserId';
import { usePersistedSWR } from '@/lib/clientCache';
import { fetchSubscriptionsBundle } from '@/lib/accountBundles';

export default function SubscriptionClient({
    plans: initialPlans,
    currentSubscription: initialCurrentSubscription,
    freeListingsUsed: initialFreeListingsUsed,
}) {
    const userId = useSessionUserId();
    const { data: fetchedBundle, isBootstrapping } = usePersistedSWR(
        'subscriptions-bundle',
        initialPlans !== undefined ? null : userId,
        fetchSubscriptionsBundle,
        { requireAuth: false }
    );

    const plans = initialPlans !== undefined ? initialPlans : (fetchedBundle?.plans || []);
    const currentSubscription = initialCurrentSubscription !== undefined
        ? initialCurrentSubscription
        : (fetchedBundle?.currentSubscription || null);
    const freeListingsUsed = initialFreeListingsUsed !== undefined
        ? initialFreeListingsUsed
        : (fetchedBundle?.freeListingsUsed || 0);

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [billingCycle, setBillingCycle] = useState('Monthly');
    const router = useRouter();

    const isActive = (currentSubscription?.status === 'Active' || currentSubscription?.status === 'active') &&
        new Date(currentSubscription.end_date) > new Date();
    const isPending = (currentSubscription?.status === 'Pending' || currentSubscription?.status === 'pending');
    const isExpired = (currentSubscription?.status === 'Active' || currentSubscription?.status === 'active') &&
        new Date(currentSubscription.end_date) <= new Date();

    const handleSubscribe = async (planId) => {
        try {
            setLoading(true);
            setError(null);

            const { Capacitor } = await import('@capacitor/core');
            const isNative = Capacitor.isNativePlatform();

            const response = await fetch('/api/subscriptions/create', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ 
                    planId,
                    isApp: isNative
                }),
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || 'Failed to initialize subscription');
            }

            if (data.authorization_url) {
                // Redirect to Paystack
                if (isNative) {
                    const { Browser } = await import('@capacitor/browser');
                    await Browser.open({ url: data.authorization_url, presentationStyle: 'popover' });
                } else {
                    window.location.href = data.authorization_url;
                }
            } else if (data.redirectUrl) {
                // Direct activation for free ($0) plan
                router.push(data.redirectUrl);
            } else {
                throw new Error('No payment URL received');
            }
        } catch (err) {
            console.error('Subscription error:', err);
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleCancelPending = async () => {
        if (!currentSubscription?.id) {
            console.error('No subscription ID found to cancel');
            alert('Error: Could not find subscription details. Please refresh the page.');
            return;
        }
        
        try {
            setLoading(true);
            setError(null);

            const response = await fetch('/api/subscriptions/cancel', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ 
                    subscriptionId: currentSubscription.id
                }),
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || 'Failed to cancel pending subscription');
            }

            // Forced reload to clear any server-side caching and re-fetch everything
            window.location.reload();
        } catch (err) {
            console.error('Cancel error:', err);
            setError(err.message);
            alert(`Failed to cancel: ${err.message}`);
        } finally {
            setLoading(false);
        }
    };

    const filteredPlans = plans.filter(plan => {
        if (billingCycle === 'Monthly') return plan.duration_months === 1;
        if (billingCycle === 'Annual') return plan.duration_months === 12;
        return true;
    });

    if (initialPlans === undefined && isBootstrapping && !fetchedBundle) {
        return <DashboardShellSkeleton rows={4} />;
    }

    return (
        <div className="flex flex-col gap-6 px-4 sm:px-6 lg:px-8 py-4 pb-24 max-w-5xl mx-auto w-full">
            {/* Billing Toggle */}
            <div className="flex py-6 max-w-md mx-auto w-full">
                <div className="flex h-12 flex-1 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                    <label className={`flex cursor-pointer h-full grow items-center justify-center overflow-hidden rounded-lg px-2 ${billingCycle === 'Monthly' ? 'bg-white dark:bg-slate-700 shadow-sm text-[#0e171b] dark:text-white' : 'text-slate-500 dark:text-slate-400'} text-sm font-bold transition-all`}>
                        <span className="truncate">Monthly</span>
                        <input
                            className="invisible w-0"
                            name="billing-cycle"
                            type="radio"
                            value="Monthly"
                            checked={billingCycle === 'Monthly'}
                            onChange={() => setBillingCycle('Monthly')}
                        />
                    </label>
                    <label className={`flex cursor-pointer h-full grow items-center justify-center overflow-hidden rounded-lg px-2 ${billingCycle === 'Annual' ? 'bg-white dark:bg-slate-700 shadow-sm text-[#0e171b] dark:text-white' : 'text-slate-500 dark:text-slate-400'} text-sm font-bold transition-all`}>
                        <span className="truncate">Annual</span>
                        <input
                            className="invisible w-0"
                            name="billing-cycle"
                            type="radio"
                            value="Annual"
                            checked={billingCycle === 'Annual'}
                            onChange={() => setBillingCycle('Annual')}
                        />
                    </label>
                </div>
            </div>

            {/* Savings Hint */}
            {billingCycle === 'Annual' && (
                <div className="mb-2">
                    <div className="inline-flex items-center gap-2 bg-[#1daddd]/10 text-[#1daddd] px-3 py-1.5 rounded-full border border-[#1daddd]/20">
                        <DynamicLucideIcon name="auto_awesome" className="text-[16px]" />
                        <span className="text-xs font-bold tracking-wide">SAVE 20% WITH ANNUAL BILLING</span>
                    </div>
                </div>
            )}

            {isActive && (
                <div className="p-4 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-xl text-sm border border-emerald-100 dark:border-emerald-500/20 mb-4 flex items-center gap-2">
                    <DynamicLucideIcon name="check_circle" className="text-[20px]" />
                    <div>
                        <p className="font-bold">You have an active {currentSubscription.plan?.name} subscription</p>
                        <p className="text-xs opacity-80">Valid until {new Date(currentSubscription.end_date).toLocaleDateString()}</p>
                    </div>
                </div>
            )}

            {isExpired && (
                <div className="p-4 bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400 rounded-xl text-sm border border-red-100 dark:border-red-500/20 mb-4 flex items-center gap-2">
                    <DynamicLucideIcon name="error" className="text-[20px]" />
                    <div>
                        <p className="font-bold">Your {currentSubscription.plan?.name} subscription has expired</p>
                        <p className="text-xs opacity-80">Expired on {new Date(currentSubscription.end_date).toLocaleDateString()}</p>
                    </div>
                </div>
            )}

            {isPending && !isActive && (
                <div className="p-4 bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 rounded-xl text-sm border border-amber-100 dark:border-amber-500/20 mb-4 flex items-center justify-between gap-2 overflow-hidden">
                    <div className="flex items-center gap-2">
                        <DynamicLucideIcon name="pending" className="text-[20px]" />
                        <div>
                            <p className="font-bold">You have a pending subscription</p>
                            <p className="text-xs opacity-80">Please complete your payment to activate.</p>
                        </div>
                    </div>
                    <button 
                        onClick={handleCancelPending}
                        disabled={loading}
                        className="bg-amber-600 dark:bg-amber-500 text-white px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap active:scale-95 transition-transform"
                    >
                        {loading ? '...' : 'Cancel & Retry'}
                    </button>
                </div>
            )}

            {error && (
                <div className="p-4 bg-red-50 text-red-600 rounded-xl text-sm mb-4">
                    {error}
                </div>
            )}

            {!isActive && (
                <div className="p-4 bg-gradient-to-r from-amber-500/15 via-amber-500/10 to-transparent border border-amber-500/25 rounded-2xl flex items-center gap-3.5 mb-2">
                    <div className="size-10 rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                        <DynamicLucideIcon name="stars" className="text-xl" />
                    </div>
                    <div>
                        <p className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                            <span>Free Trial:</span>
                            <span className="text-amber-600 dark:text-amber-400 font-black">{Math.max(0, 3 - freeListingsUsed)} of 3</span>
                            <span>listings remaining</span>
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {freeListingsUsed < 3 
                                ? 'Every seller starts with 3 free listings. Subscribe below when you are ready for unlimited listings!'
                                : 'You have used your 3 free trial listings. Subscribe below to post unlimited listings.'}
                        </p>
                    </div>
                </div>
            )}

            {/* Pricing Cards */}
            <div className={`grid grid-cols-1 gap-6 ${filteredPlans.length >= 3 ? 'md:grid-cols-2 lg:grid-cols-3' : filteredPlans.length === 2 ? 'md:grid-cols-2 max-w-3xl mx-auto w-full' : 'max-w-md mx-auto w-full'}`}>
                {filteredPlans.map((plan) => {
                    const isCurrentPlan = currentSubscription?.plan_id === plan.id;
                    return (
                        <div key={plan.id} className={`relative flex flex-col gap-5 rounded-2xl border ${plan.duration_months === 12 ? 'border-2 border-[#1daddd] shadow-[0_10px_30px_rgba(25,161,230,0.15)]' : 'border-slate-200 dark:border-slate-800'} bg-white dark:bg-slate-900 p-6 transition-all`}>
                            {plan.duration_months === 12 && (
                                <div className="absolute -top-3 right-6 bg-[#1daddd] text-white text-[10px] font-extrabold uppercase tracking-widest px-3 py-1 rounded-full shadow-lg">
                                    Best Value
                                </div>
                            )}
                            <div className="flex flex-col gap-1">
                                <h3 className={`text-sm font-bold uppercase tracking-wider ${plan.duration_months === 12 ? 'text-[#1daddd]' : 'text-slate-500 dark:text-slate-400'}`}>
                                    {plan.name}
                                </h3>
                                <div className="flex items-baseline gap-1">
                                    <span className="text-[#0e171b] dark:text-white text-4xl font-extrabold leading-tight tracking-tighter">
                                        ₵{plan.price}
                                    </span>
                                    <span className="text-slate-500 dark:text-slate-400 text-base font-semibold leading-tight">
                                        /{plan.duration_months === 12 ? 'yr' : 'mo'}
                                    </span>
                                </div>
                                <p className="text-slate-400 text-xs">{plan.description || `For ${plan.duration_months > 1 ? 'long-term' : 'regular'} sellers.`}</p>
                            </div>

                            <div className="flex flex-col gap-3">
                                {plan.features?.map((feature, index) => (
                                    <div key={index} className="text-[14px] font-medium leading-normal flex gap-3 text-slate-700 dark:text-slate-200">
                                        <DynamicLucideIcon name="check_circle" className={`${plan.duration_months === 12 ? 'text-[#1daddd]' : 'text-slate-400'} text-[20px]`} />
                                        {feature}
                                    </div>
                                ))}
                            </div>

                            <button
                                disabled={loading || isActive || isPending}
                                onClick={() => handleSubscribe(plan.id)}
                                className={`w-full flex cursor-pointer items-center justify-center rounded-xl h-12 px-4 ${plan.duration_months === 12 ? 'bg-[#1daddd] text-white shadow-md hover:bg-[#1daddd]/90' : 'bg-slate-100 dark:bg-slate-800 text-[#0e171b] dark:text-white hover:bg-slate-200 dark:hover:bg-slate-700'} text-sm font-bold tracking-tight transition-all disabled:opacity-50`}
                            >
                                {loading ? 'Processing...' : (
                                    isActive ? (isCurrentPlan ? 'Current Plan' : 'Active Plan') :
                                        (isPending ? 'Pending Payment' : (parseFloat(plan.price || 0) <= 0 ? 'Activate Plan (Free)' : 'Upgrade Now'))
                                )}
                            </button>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
