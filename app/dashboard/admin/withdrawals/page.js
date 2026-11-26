import { createClient, createServiceRoleClient } from '@/utils/supabase/server';
import { redirect } from 'next/navigation';
import WithdrawalsClient from './WithdrawalsClient';

export default async function AdminWithdrawalsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  // Admin check
  const { data: profile } = await supabase
    .from('profiles')
    .select('is_admin')
    .eq('id', user.id)
    .single();

  if (!profile || !profile.is_admin) {
    redirect('/dashboard');
  }

  let adminSupabase;
  try {
    adminSupabase = createServiceRoleClient();
  } catch {
    adminSupabase = supabase;
  }

  // Fetch bounded withdrawal requests page + KPI summary in parallel
  const [{ data: withdrawalRequests, error: queryError }, { data: kpis, error: kpiErr }] = await Promise.all([
    adminSupabase
      .from('withdrawal_requests')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100),
    adminSupabase.rpc('get_admin_dashboard_kpis'),
  ]);

  // Log error if query fails
  if (queryError) {
    console.error('Error fetching withdrawal requests:', queryError);
  }

  // Fetch related data separately if we have requests (scoped strictly to userIds on this page)
  let normalizedRequests = [];
  if (withdrawalRequests && withdrawalRequests.length > 0) {
    // Get unique user IDs
    const userIds = [...new Set(withdrawalRequests.map(r => r.user_id).filter(Boolean))];

    // Fetch profiles and scoped wallets in parallel
    let profiles = [];
    let wallets = [];
    if (userIds.length > 0) {
      const [profilesRes, walletsRes] = await Promise.all([
        adminSupabase
          .from('profiles')
          .select('id, display_name, email, bank_account_details, momo_details')
          .in('id', userIds),
        adminSupabase
          .from('wallets')
          .select('id, user_id, balance, pending_balance')
          .in('user_id', userIds),
      ]);

      if (!profilesRes.error && profilesRes.data) {
        profiles = profilesRes.data;
      }
      if (!walletsRes.error && walletsRes.data) {
        wallets = walletsRes.data;
      }
    }

    // Join the data by matching wallet_id OR user_id
    normalizedRequests = withdrawalRequests.map(request => ({
      ...request,
      user: profiles.find(p => p.id === request.user_id) || null,
      wallet: wallets.find(w => (request.wallet_id && w.id === request.wallet_id) || (request.user_id && w.user_id === request.user_id)) || null,
    }));
  }

  // Calculate global stats from SQL KPI RPC (fallback to page slice if RPC not yet applied)
  const wKpi = !kpiErr && kpis?.withdrawals ? kpis.withdrawals : null;
  const totalCount = wKpi ? Number(wKpi.total || 0) : normalizedRequests.length;
  const pendingCount = wKpi ? Number(wKpi.pending || 0) : normalizedRequests.filter(r => r.status === 'Pending').length;
  const approvedCount = wKpi ? Number(wKpi.approved || 0) : normalizedRequests.filter(r => r.status === 'Approved').length;
  const rejectedCount = wKpi ? Number(wKpi.rejected || 0) : normalizedRequests.filter(r => r.status === 'Rejected').length;
  const completedCount = normalizedRequests.filter(r => r.status === 'Completed').length;
  const totalAmount = wKpi ? Number(wKpi.totalAmount || 0) : normalizedRequests.reduce((sum, r) => sum + parseFloat(r.amount || 0), 0);
  const pendingAmount = wKpi ? Number(wKpi.pendingAmount || 0) : normalizedRequests
    .filter(r => r.status === 'Pending')
    .reduce((sum, r) => sum + parseFloat(r.amount || 0), 0);

  return (
    <div className="space-y-8 pb-12">
      <WithdrawalsClient
        initialRequests={normalizedRequests}
        stats={{
          total: totalCount,
          pending: pendingCount,
          approved: approvedCount,
          rejected: rejectedCount,
          completed: completedCount,
          totalAmount: totalAmount,
          pendingAmount: pendingAmount
        }}
        error={queryError ? queryError.message : null}
      />
    </div>
  );
}

