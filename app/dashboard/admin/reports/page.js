import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import { createClient, createServiceRoleClient } from '@/utils/supabase/server';
import { redirect } from 'next/navigation';
import ReportsClient from './ReportsClient';

export default async function AdminReportsPage({ searchParams }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  let adminSupabase;
  try {
    adminSupabase = createServiceRoleClient();
  } catch {
    adminSupabase = supabase;
  }

  // Get filter from search params
  const resolvedSearchParams = await searchParams;
  const statusFilter = resolvedSearchParams?.status || 'all';

  // Fetch bounded reports page
  let query = adminSupabase
    .from('reports')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50);

  // Apply status filter
  if (statusFilter !== 'all') {
    query = query.eq('status', statusFilter);
  }

  const [{ data: rawReports, error }, { data: kpis, error: kpiErr }] = await Promise.all([
    query,
    adminSupabase.rpc('get_admin_dashboard_kpis'),
  ]);
  let reports = rawReports || [];

  // Manually fetch related data
  if (reports.length > 0) {
    const productIds = [...new Set(reports.map(r => r.product_id).filter(Boolean))];
    const reporterIds = [...new Set(reports.map(r => r.reporter_id).filter(Boolean))];
    const reportedUserIds = [...new Set(reports.map(r => r.reported_user_id).filter(Boolean))];

    const [productsResult, reportersResult, reportedUsersResult] = await Promise.all([
      productIds.length > 0 ? adminSupabase.from('products').select('id, title').in('id', productIds) : { data: [] },
      reporterIds.length > 0 ? adminSupabase.from('profiles').select('id, email, display_name').in('id', reporterIds) : { data: [] },
      reportedUserIds.length > 0 ? adminSupabase.from('profiles').select('id, email, display_name').in('id', reportedUserIds) : { data: [] }
    ]);

    const products = productsResult.data || [];
    const reporters = reportersResult.data || [];
    const reportedUsers = reportedUsersResult.data || [];

    const productMap = new Map(products.map(p => [p.id, p]));
    const reporterMap = new Map(reporters.map(p => [p.id, p]));
    const reportedUserMap = new Map(reportedUsers.map(p => [p.id, p]));

    reports = reports.map(r => ({
      ...r,
      product: productMap.get(r.product_id) || null,
      reporter: reporterMap.get(r.reporter_id) || null,
      reportedUser: reportedUserMap.get(r.reported_user_id) || null
    }));
  }

  let stats;
  if (!kpiErr && kpis?.reports) {
    stats = {
      total: Number(kpis.reports.total || 0),
      pending: Number(kpis.reports.pending || 0),
      resolved: Number(kpis.reports.resolved || 0),
      dismissed: Number(kpis.reports.dismissed || 0),
    };
  } else {
    const [totalR, pendingR, resolvedR, dismissedR] = await Promise.all([
      adminSupabase.from('reports').select('id', { count: 'estimated', head: true }),
      adminSupabase.from('reports').select('id', { count: 'estimated', head: true }).eq('status', 'Pending'),
      adminSupabase.from('reports').select('id', { count: 'estimated', head: true }).eq('status', 'Resolved'),
      adminSupabase.from('reports').select('id', { count: 'estimated', head: true }).eq('status', 'Dismissed'),
    ]);
    stats = {
      total: totalR.count || 0,
      pending: pendingR.count || 0,
      resolved: resolvedR.count || 0,
      dismissed: dismissedR.count || 0,
    };
  }

  return (
    <div className="space-y-8">
      {error && (
        <div className="flex items-center gap-2 text-red-500 bg-red-500/10 p-4 rounded-xl border border-red-500/20">
          <DynamicLucideIcon name="error" className="text-[20px]" />
          <p className="text-sm font-medium">Error loading compliance data: {error.message}</p>
        </div>
      )}

      <ReportsClient
        initialReports={reports}
        stats={stats}
      />
    </div>
  );
}

