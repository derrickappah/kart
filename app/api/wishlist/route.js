import { NextResponse } from 'next/server';
import { createClient, createServiceRoleReadClient, getAuthUserId } from '@/utils/supabase/server';
import { applyKeysetPagination, buildCursorPage, decodeCursor } from '@/lib/pagination';
import { buildCdnImageUrl } from '@/lib/r2';

export async function GET(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);

    if (!userId) {
      return NextResponse.json(
        { ids: [], items: [], hasMore: false, nextCursor: null },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const { searchParams } = new URL(request.url);
    const includeProducts = searchParams.get('include') === 'products';

    if (!includeProducts) {
      const readClient = createServiceRoleReadClient();
      const { data, error } = await readClient
        .from('wishlist')
        .select('product_id')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(500);

      if (error) {
        console.error('Error fetching wishlist ids:', error);
        return NextResponse.json({ ids: [] }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
      }

      return NextResponse.json(
        { ids: (data || []).map((row) => row.product_id) },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const limit = Math.max(1, Math.min(50, parseInt(searchParams.get('limit') || '20', 10) || 20));
    const cursor = decodeCursor(searchParams.get('cursor'));
    const readClient = createServiceRoleReadClient();

    let query = readClient
      .from('wishlist')
      .select(
        `
        id, product_id, created_at,
        product:products(
          id, title, price, image_url, images, condition, campus, category, status, seller_id, created_at,
          seller:profiles(display_name, avatar_url, is_verified)
        )
      `
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

    if (cursor) {
      query = applyKeysetPagination(query, cursor, { direction: 'desc', sortColumn: 'created_at' });
    }

    const { data, error } = await query.limit(limit + 1);
    if (error) {
      throw new Error(error.message);
    }

    const page = buildCursorPage(data || [], limit);
    const items = page.items.map((row) => ({
      ...row,
      product: row.product
        ? { ...row.product, image_url: buildCdnImageUrl(row.product.image_url, 'card') }
        : null,
    }));

    return NextResponse.json(
      {
        ids: items.map((r) => r.product_id),
        items,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    console.error('Wishlist ids error:', error);
    return NextResponse.json({ ids: [] }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}
