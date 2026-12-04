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
    const unreadOnly = searchParams.get('unreadOnly') === 'true';
    const limit = Math.max(1, Math.min(50, parseInt(searchParams.get('limit') || '20', 10) || 20));
    const cursor = decodeCursor(searchParams.get('cursor'));

    const readClient = createServiceRoleReadClient();
    const readExpiryCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    let query = readClient
      .from('notifications')
      .select('id, user_id, type, title, message, related_order_id, is_read, read_at, created_at')
      .eq('user_id', userId)
      .or(`is_read.eq.false,read_at.is.null,read_at.gt.${readExpiryCutoff}`)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

    if (unreadOnly) {
      query = query.eq('is_read', false);
    }

    if (cursor) {
      query = applyKeysetPagination(query, cursor, { direction: 'desc', sortColumn: 'created_at' });
    }

    const [{ data, error }, { count: unreadCount }] = await Promise.all([
      query.limit(limit + 1),
      readClient
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('is_read', false),
    ]);

    if (error) {
      throw new Error(error.message);
    }

    const page = buildCursorPage(data || [], limit);
    return NextResponse.json(
      {
        notifications: page.items,
        unreadCount: unreadCount || 0,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('[API GET /notifications] Error:', err?.message || err);
    return NextResponse.json(
      { error: 'Failed to load notifications' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
