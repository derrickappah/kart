'use client';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import EmptyStateIllustration from '@/components/EmptyStateIllustration';
import { useState, useEffect, useMemo } from 'react';
import { createClient } from '../../../utils/supabase/client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import DesktopDashboardShell from '@/components/dashboard/DesktopDashboardShell';
import DashboardShellSkeleton from '@/components/dashboard/DashboardShellSkeleton';
import { useSessionUserId } from '@/app/hooks/useSessionUserId';
import { usePersistedSWR } from '@/lib/clientCache';
import { fetchWalletBundle } from '@/lib/accountBundles';

export default function WalletClient({ initialWallet, initialTransactions }) {
    const router = useRouter();
    const supabase = createClient();
    const userId = useSessionUserId();
    const { data: fetchedBundle, isBootstrapping, mutate: mutateWallet } = usePersistedSWR(
        'wallet-bundle',
        initialWallet !== undefined ? null : userId,
        fetchWalletBundle,
        { requireAuth: initialWallet === undefined }
    );

    const [walletOverride, setWalletOverride] = useState(null);
    const wallet = walletOverride || initialWallet || fetchedBundle?.wallet || { balance: 0, pending_balance: 0 };
    const transactions = initialTransactions !== undefined ? initialTransactions : (fetchedBundle?.transactions || []);
    const [showAllTransactions, setShowAllTransactions] = useState(false);
    const [showToast, setShowToast] = useState(false);
    const [toastMessage, setToastMessage] = useState('');

    const sortedTransactions = useMemo(() => {
        return [...transactions].sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
    }, [transactions]);

    const displayedTransactions = showAllTransactions ? sortedTransactions : sortedTransactions.slice(0, 5);

    useEffect(() => {
        const queryParams = new URLSearchParams(window.location.search);
        const reference = queryParams.get('ref');

        if (reference && reference.startsWith('wdp_')) {
            // Verify payment with Paystack
            const verifyPayment = async () => {
                try {
                    const response = await fetch('/api/wallet/verify-payment', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ reference }),
                    });

                    const data = await response.json();

                    if (data.success) {
                        // Update wallet state immediately
                        setWalletOverride((prev) => ({
                            ...(prev || wallet),
                            balance: data.balance
                        }));
                        mutateWallet();

                        setToastMessage(`Success! GHS ${data.amount?.toFixed(2) || '0.00'} added to your wallet.`);
                        setShowToast(true);
                        setTimeout(() => setShowToast(false), 5000);

                        // Clear query params and refresh in background
                        router.replace('/dashboard/wallet');
                        setTimeout(() => router.refresh(), 500);
                    } else {
                        setToastMessage(data.message || 'Payment verification failed');
                        setShowToast(true);
                        setTimeout(() => setShowToast(false), 5000);
                    }
                } catch (error) {
                    console.error('Payment verification error:', error);
                    setToastMessage('Error verifying payment. Please refresh the page.');
                    setShowToast(true);
                }
            };

            verifyPayment();
        }
    }, [router]);

    const handleInviteNow = () => {
        // In a real app, this would get the user's specific referral link
        // For now, we'll use a generic link with their ID if available
        const baseUrl = window.location.origin;
        const referralLink = wallet?.user_id 
            ? `${baseUrl}/signup?ref=${wallet.user_id}`
            : `${baseUrl}/signup`;

        navigator.clipboard.writeText(referralLink).then(() => {
            setToastMessage('Referral link copied to clipboard!');
            setShowToast(true);
            setTimeout(() => setShowToast(false), 3000);
        }).catch(err => {
            console.error('Failed to copy: ', err);
            // Fallback for browsers that don't support clipboard API
            alert('Share KART with your friends to earn credit!');
        });
    };

    const getTransactionIcon = (type) => {
        switch (type) {
            case 'Credit':
            case 'Refund':
                return 'menu_book';
            case 'Debit':
            case 'Withdrawal':
                return 'account_balance';
            default:
                return 'payments';
        }
    };

    if (initialWallet === undefined && (isBootstrapping || userId === null)) {
        return (
            <DesktopDashboardShell>
                <DashboardShellSkeleton rows={4} />
            </DesktopDashboardShell>
        );
    }

    return (
        <DesktopDashboardShell>
            <div className={`bg-white dark:bg-[#242428] text-[#0e181b] dark:text-white font-display antialiased flex flex-col ${displayedTransactions.length === 0 ? 'h-[calc(100dvh-130px)] overflow-hidden overscroll-none md:h-full' : 'min-h-[calc(100dvh-130px)] md:min-h-full md:h-full'}`}>
                <main className={`max-w-2xl md:max-w-none w-full mx-auto flex-1 flex flex-col bg-white dark:bg-[#242428] md:border md:border-gray-100 dark:md:border-gray-800 md:rounded-3xl shadow-sm p-0 md:p-6 ${displayedTransactions.length > 0 ? 'pb-28 md:pb-8 lg:pb-12' : 'pb-4 md:pb-6'}`}>
                {/* Main Balance Card Section */}
                <div className="p-4">
                    <div className="relative flex flex-col overflow-hidden rounded-2xl shadow-[0_8px_30px_rgb(0,0,0,0.06)] bg-white dark:bg-[#1a2b31] border border-slate-100 dark:border-slate-800 transition-all duration-300">
                        {/* Decorative background elements */}
                        <div className="absolute -top-12 -right-12 w-32 h-32 bg-[#1daddd]/10 rounded-full blur-3xl"></div>

                        <div className={`relative flex flex-col items-center justify-center gap-1 px-6 ${displayedTransactions.length > 0 ? 'py-8' : 'py-5 sm:py-8'}`}>
                            <p className="text-[#4f8596] dark:text-slate-400 text-sm font-bold tracking-wide uppercase">Total Balance</p>
                            <div className="flex items-baseline gap-1">
                                <span className="text-2xl font-black text-[#1daddd]">GHS</span>
                                <p className="text-5xl font-black tracking-tight">
                                    {(parseFloat(wallet?.balance || 0) + parseFloat(wallet?.pending_balance || 0)).toFixed(2)}
                                </p>
                            </div>

                            {parseFloat(wallet?.pending_balance || 0) > 0 && (
                                <div className="flex items-center gap-1.5 mt-1 text-[#4f8596] dark:text-slate-400">
                                    <DynamicLucideIcon name="schedule" className="text-sm" />
                                    <p className="text-xs font-bold">
                                        GHS {parseFloat(wallet.pending_balance).toFixed(2)} Pending
                                    </p>
                                </div>
                            )}
                        </div>

                        {/* Action Button Group */}
                        <div className="flex gap-3 p-4 pt-0">
                            <Link href="/dashboard/wallet/deposit" className="flex-1 btn-primary h-14">
                                <DynamicLucideIcon name="add_circle" className="text-xl" />
                                <span>Add Funds</span>
                            </Link>
                            <Link href="/dashboard/wallet/withdraw" className="flex-1 btn-primary h-14">
                                <DynamicLucideIcon name="account_balance_wallet" className="text-xl" />
                                <span>Withdraw</span>
                            </Link>
                        </div>
                    </div>
                </div>

                {/* Recent Transactions Section Header */}
                <div className={`flex items-center justify-between px-5 ${displayedTransactions.length > 0 ? 'pb-3 pt-6' : 'pb-2 pt-2 lg:pt-4'}`}>
                    <h2 className="text-[20px] font-black tracking-tight">
                        {showAllTransactions ? 'All Transactions' : 'Recent Transactions'}
                    </h2>
                    {sortedTransactions.length > 5 && (
                        <button 
                            onClick={() => setShowAllTransactions(prev => !prev)}
                            className="text-primary text-sm font-bold hover:underline focus:outline-none"
                        >
                            {showAllTransactions ? 'Show less' : 'See all'}
                        </button>
                    )}
                </div>

                {/* Transaction List */}
                <div className={`px-4 space-y-2 ${displayedTransactions.length === 0 ? 'flex-1 flex flex-col' : ''}`}>
                    {displayedTransactions.length > 0 ? (
                        displayedTransactions.map((t) => {
                            const isCredit = t.transaction_type === 'Credit' || t.transaction_type === 'Refund';
                            return (
                                <div key={t.id} className="flex items-center gap-4 bg-white dark:bg-[#1a2b31] p-4 min-h-[80px] rounded-2xl shadow-sm hover:shadow-md transition-shadow">
                                    <div className={`flex items-center justify-center rounded-xl shrink-0 size-12 ${isCredit ? 'bg-green-50 dark:bg-green-900/20 text-green-600' : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                                        <DynamicLucideIcon name={getTransactionIcon(t.transaction_type)} />
                                    </div>
                                    <div className="flex flex-col flex-1 justify-center min-w-0">
                                        <p className="text-[#0e181b] dark:text-white text-base font-bold leading-tight truncate">
                                            {t.order?.product?.title || t.description || t.transaction_type}
                                        </p>
                                        <p className="text-[#4f8596] dark:text-slate-400 text-xs font-bold mt-1 uppercase tracking-tighter">
                                            {new Date(t.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} • {new Date(t.created_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })}
                                        </p>
                                    </div>
                                    <div className="text-right">
                                        <p className={`text-base font-black ${isCredit ? 'text-green-600' : 'text-[#0e181b] dark:text-white'}`}>
                                            {isCredit ? '+' : '-'}GHS {parseFloat(t.amount).toFixed(2)}
                                        </p>
                                        <p className={`text-[10px] font-black uppercase tracking-wider ${t.status === 'Completed' ? 'text-green-500' : 'text-amber-500'}`}>
                                            {t.status}
                                        </p>
                                    </div>
                                </div>
                            );
                        })
                    ) : (
                        <div className="flex-1 flex flex-col items-center justify-center text-center py-4 sm:py-8 px-6 bg-white dark:bg-[#1a2b31] rounded-2xl border-2 border-dashed border-slate-100 dark:border-slate-800">
                            <EmptyStateIllustration name="wallet" size="md" className="mb-2" priority />
                            <p className="text-slate-400 font-bold text-sm">No transactions yet</p>
                        </div>
                    )}
                </div>


            </main>

            {/* Toast Notification */}
            {showToast && (
                <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[100] animate-bounce-in">
                    <div className="bg-[#1daddd] text-white px-6 py-3 rounded-full flex items-center gap-2 shadow-xl shadow-[#1daddd]/20">
                        <DynamicLucideIcon name="check_circle" className="text-sm" />
                        <span className="text-sm font-bold">{toastMessage}</span>
                    </div>
                </div>
            )}
        </div>
        </DesktopDashboardShell>
    );
}
