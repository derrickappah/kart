import { createClient, createServiceRoleClient } from '@/utils/supabase/server';
import { isValidUuid } from '@/lib/pagination';
import { redirect } from 'next/navigation';
import OrdersListClient from './OrdersListClient';

export default async function AdminOrdersPage({ searchParams }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  const resolvedSearchParams = await searchParams;
  const escrowFilter = resolvedSearchParams?.escrow || 'all';
  const rawQ = typeof resolvedSearchParams?.q === 'string' ? resolvedSearchParams.q.trim().slice(0, 120) : '';

  const adminSupabase = createServiceRoleClient();

  // 1. Fetch filtered bounded orders page (never full-table download)
  let query = adminSupabase
    .from('orders')
    .select(`
      *,
      product:products(id, title, images, image_url),
      buyer:profiles!orders_buyer_id_profiles_fkey(display_name, email),
      seller:profiles!orders_seller_id_profiles_fkey(display_name, email)
    `)
    .order('created_at', { ascending: false })
    .limit(50);

  if (escrowFilter !== 'all') {
    query = query.eq('escrow_status', escrowFilter);
  }

  if (rawQ) {
    const safeQ = rawQ.replace(/[,%*()\\]/g, '');
    if (isValidUuid(rawQ)) {
      query = query.or(`id.eq.${rawQ},payment_reference.ilike.%${safeQ}%`);
    } else if (safeQ) {
      query = query.or(`payment_reference.ilike.%${safeQ}%,delivery_code.ilike.%${safeQ}%`);
    }
  }

  const [{ data: orders, error }, { data: kpis, error: kpiErr }] = await Promise.all([
    query,
    adminSupabase.rpc('get_admin_dashboard_kpis'),
  ]);

  // 2. Use pre-aggregated SQL KPI RPC instead of downloading all orders
  let stats;
  if (!kpiErr && kpis?.orders) {
    stats = {
      totalRevenue: Number(kpis.orders.totalRevenue || 0),
      totalCount: Number(kpis.orders.total || 0),
      heldCount: Number(kpis.orders.heldCount || 0),
      releasedCount: Number(kpis.orders.releasedCount || 0),
      refundedCount: Number(kpis.orders.refundedCount || 0),
    };
  } else {
    const [totalRes, heldRes, releasedRes, refundedRes] = await Promise.all([
      adminSupabase.from('orders').select('id', { count: 'estimated', head: true }),
      adminSupabase.from('orders').select('id', { count: 'estimated', head: true }).eq('escrow_status', 'Held'),
      adminSupabase.from('orders').select('id', { count: 'estimated', head: true }).eq('escrow_status', 'Released'),
      adminSupabase.from('orders').select('id', { count: 'estimated', head: true }).eq('escrow_status', 'Refunded'),
    ]);
    stats = {
      totalRevenue: (orders || []).reduce((sum, o) => sum + parseFloat(o.total_amount || 0), 0),
      totalCount: totalRes.count || 0,
      heldCount: heldRes.count || 0,
      releasedCount: releasedRes.count || 0,
      refundedCount: refundedRes.count || 0,
    };
  }

  return (
    <OrdersListClient
      initialOrders={orders || []}
      stats={stats}
      error={error}
    />
  );
}


