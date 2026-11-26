import { NextResponse } from 'next/server';
import {
  createServiceRoleClient,
  createServiceRoleReadClient,
  requireAdmin,
} from '@/utils/supabase/server';
import { applyKeysetPagination, buildCursorPage, decodeCursor, isValidUuid } from '@/lib/pagination';

export async function GET(request, { params }) {
  try {
    const auth = await requireAdmin(request);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { resource } = await params;
    const { searchParams } = new URL(request.url);
    const q = (searchParams.get('q') || '').trim().slice(0, 120);
    const status = (searchParams.get('status') || '').trim();
    const limit = Math.max(1, Math.min(50, parseInt(searchParams.get('limit') || '20', 10) || 20));
    const cursor = decodeCursor(searchParams.get('cursor'));
    const includeKpis = searchParams.get('includeKpis') === 'true';

    const readClient = createServiceRoleReadClient();
    let kpis = null;
    if (includeKpis || resource === 'analytics') {
      const adminPrimary = createServiceRoleClient();
      const { data: kpiData } = await adminPrimary.rpc('get_admin_dashboard_kpis');
      kpis = kpiData || null;
      if (resource === 'analytics') {
        return NextResponse.json({ kpis }, { headers: { 'Cache-Control': 'private, no-store' } });
      }
    }

    let query;
    switch (resource) {
      case 'users': {
        query = readClient
          .from('profiles')
          .select('id, display_name, full_name, email, phone, campus, avatar_url, is_admin, banned, is_verified, verification_status, created_at')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false });
        if (q) {
          if (isValidUuid(q)) query = query.eq('id', q);
          else if (q.includes('@')) query = query.eq('email', q.toLowerCase());
          else query = query.textSearch('display_name', q, { type: 'websearch', config: 'english' });
        }
        if (status === 'Banned') query = query.eq('banned', true);
        if (status === 'Active') query = query.eq('banned', false);
        break;
      }
      case 'products': {
        query = readClient
          .from('products')
          .select('id, title, price, category, condition, campus, status, image_url, seller_id, is_featured, is_boosted, created_at')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false });
        if (status && status !== 'all') query = query.eq('status', status);
        if (q) {
          if (isValidUuid(q)) query = query.eq('id', q);
          else query = query.textSearch('search_vector', q, { type: 'websearch', config: 'english' });
        }
        break;
      }
      case 'orders': {
        query = readClient
          .from('orders')
          .select('id, buyer_id, seller_id, product_id, total_amount, seller_payout_amount, status, escrow_status, refund_status, payment_method, payment_reference, created_at')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false });
        if (status && status !== 'all') query = query.eq('escrow_status', status);
        if (q) {
          if (isValidUuid(q)) query = query.eq('id', q);
          else query = query.eq('payment_reference', q);
        }
        break;
      }
      case 'withdrawals': {
        query = readClient
          .from('withdrawal_requests')
          .select('id, wallet_id, user_id, amount, currency, status, payout_method, processing_method, paystack_transfer_reference, created_at, updated_at')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false });
        if (status && status !== 'all') query = query.eq('status', status);
        if (q && isValidUuid(q)) query = query.eq('user_id', q);
        break;
      }
      case 'reports': {
        query = readClient
          .from('reports')
          .select('id, reporter_id, product_id, reported_user_id, reason, description, status, created_at')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false });
        if (status && status !== 'all') query = query.eq('status', status);
        break;
      }
      case 'verifications': {
        query = readClient
          .from('verification_requests')
          .select('id, user_id, student_id, student_id_image, face_image, status, admin_notes, created_at')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false });
        if (status && status !== 'all') query = query.eq('status', status);
        break;
      }
      case 'transactions': {
        query = readClient
          .from('wallet_transactions')
          .select('id, wallet_id, order_id, transaction_type, amount, balance_before, balance_after, status, reference, description, created_at')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false });
        if (status && status !== 'all') query = query.eq('transaction_type', status);
        if (q) query = query.eq('reference', q);
        break;
      }
      default:
        return NextResponse.json({ error: 'Unknown admin console resource' }, { status: 404 });
    }

    if (cursor) {
      query = applyKeysetPagination(query, cursor, { direction: 'desc', sortColumn: 'created_at' });
    }

    const { data, error } = await query.limit(limit + 1);
    if (error) {
      throw new Error(error.message);
    }

    const page = buildCursorPage(data || [], limit);
    return NextResponse.json(
      {
        resource,
        items: page.items,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
        ...(kpis ? { kpis } : {}),
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('[API GET /admin/console] Error:', err?.message || err);
    return NextResponse.json(
      { error: 'Failed to load admin console resource' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
