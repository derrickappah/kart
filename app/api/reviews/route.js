import { NextResponse } from 'next/server';
import { createReadReplicaClient } from '@/utils/supabase/public';
import { applyKeysetPagination, buildCursorPage, decodeCursor, isValidUuid } from '@/lib/pagination';
import { buildCdnImageUrl } from '@/lib/r2';

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const productId = searchParams.get('productId');
    const sellerId = searchParams.get('sellerId');
    const limit = Math.max(1, Math.min(50, parseInt(searchParams.get('limit') || '20', 10) || 20));
    const cursor = decodeCursor(searchParams.get('cursor'));

    if (!productId && !sellerId) {
      return NextResponse.json({ error: 'productId or sellerId is required' }, { status: 400 });
    }
    if ((productId && !isValidUuid(productId)) || (sellerId && !isValidUuid(sellerId))) {
      return NextResponse.json({ error: 'Invalid identifier' }, { status: 400 });
    }

    const supabase = createReadReplicaClient();
    let query = supabase
      .from('reviews')
      .select(
        `
        id, order_id, product_id, seller_id, buyer_id, rating, comment, created_at,
        buyer:profiles!reviews_buyer_id_fkey(id, display_name, avatar_url)
      `
      )
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

    if (productId) query = query.eq('product_id', productId);
    if (sellerId) query = query.eq('seller_id', sellerId);
    if (cursor) {
      query = applyKeysetPagination(query, cursor, { direction: 'desc', sortColumn: 'created_at' });
    }

    const { data, error } = await query.limit(limit + 1);
    if (error) {
      throw new Error(error.message);
    }

    const page = buildCursorPage(data || [], limit);
    const reviews = page.items.map((r) => ({
      ...r,
      buyer: r.buyer ? { ...r.buyer, avatar_url: buildCdnImageUrl(r.buyer.avatar_url, 'avatar') } : null,
    }));

    return NextResponse.json(
      {
        reviews,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
      },
      { headers: { 'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=120' } }
    );
  } catch (err) {
    console.error('[API GET /reviews] Error:', err?.message || err);
    return NextResponse.json(
      { error: 'Failed to load reviews' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
