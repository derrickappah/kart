import { NextResponse } from 'next/server';
import { createClient, createServiceRoleReadClient, getAuthUserId } from '@/utils/supabase/server';
import { applyKeysetPagination, buildCursorPage, decodeCursor } from '@/lib/pagination';

export async function GET(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const role = searchParams.get('role') === 'seller' ? 'seller' : 'buyer';
    const status = searchParams.get('status') || '';
    const limit = Math.max(1, Math.min(50, parseInt(searchParams.get('limit') || '20', 10) || 20));
    const cursor = decodeCursor(searchParams.get('cursor'));

    const readClient = createServiceRoleReadClient();
    const roleColumn = role === 'seller' ? 'seller_id' : 'buyer_id';

    let query = readClient
      .from('orders')
      .select(
        `
        id, buyer_id, seller_id, product_id, quantity, unit_price, total_amount,
        seller_payout_amount, platform_fee_total, status, escrow_status, refund_status,
        currency, payment_method, created_at, updated_at,
        product:products(id, title, image_url, images, price, campus),
        buyer:profiles!orders_buyer_id_profiles_fkey(id, display_name, avatar_url, is_verified),
        seller:profiles!orders_seller_id_profiles_fkey(id, display_name, avatar_url, is_verified)
      `
      )
      .eq(roleColumn, userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

    if (status && status !== 'all') {
      query = query.eq('status', status);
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
        orders: page.items,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('[API GET /orders] Error:', err?.message || err);
    return NextResponse.json(
      { error: 'Failed to load orders' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
