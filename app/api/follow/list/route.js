import { NextResponse } from 'next/server';
import { createReadReplicaClient } from '@/utils/supabase/public';
import { applyKeysetPagination, buildCursorPage, decodeCursor, isValidUuid } from '@/lib/pagination';
import { buildCdnImageUrl } from '@/lib/r2';

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId');
    const type = searchParams.get('type') === 'following' ? 'following' : 'followers';
    const rawLimit = parseInt(searchParams.get('limit') || '50', 10);
    const limit = Math.max(1, Math.min(100, Number.isFinite(rawLimit) ? rawLimit : 50));
    const cursor = decodeCursor(searchParams.get('cursor'));

    if (!userId || !isValidUuid(userId)) {
      return NextResponse.json({ error: 'Valid userId is required' }, { status: 400 });
    }

    const supabase = createReadReplicaClient();
    const filterCol = type === 'followers' ? 'following_id' : 'follower_id';
    const targetCol = type === 'followers' ? 'follower_id' : 'following_id';

    let query = supabase
      .from('follows')
      .select(`id, ${targetCol}, created_at`)
      .eq(filterCol, userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

    if (cursor) {
      query = applyKeysetPagination(query, cursor, { direction: 'desc', sortColumn: 'created_at' });
    }

    const { data: followRecords, error: followError } = await query.limit(limit + 1);
    if (followError) {
      console.error('Error fetching follows:', followError);
      return NextResponse.json({ error: 'Failed to fetch follow list' }, { status: 500 });
    }

    const page = buildCursorPage(followRecords || [], limit);
    if (page.items.length === 0) {
      return NextResponse.json(
        { data: [], hasMore: false, nextCursor: null },
        { headers: { 'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=60' } }
      );
    }

    const targetIds = page.items.map((f) => f[targetCol]).filter(Boolean);
    const { data: profiles, error: profilesError } = await supabase
      .from('profiles')
      .select('id, display_name, username, avatar_url, is_verified, campus, banned')
      .in('id', targetIds);

    if (profilesError) {
      console.error('Error fetching follow profiles:', profilesError);
      return NextResponse.json({ error: 'Failed to fetch profiles' }, { status: 500 });
    }

    const profilesMap = new Map(
      (profiles || [])
        .filter((p) => !p.banned)
        .map((p) => [
          p.id,
          {
            id: p.id,
            display_name: p.display_name,
            username: p.username,
            avatar_url: buildCdnImageUrl(p.avatar_url, 'avatar'),
            is_verified: p.is_verified,
            campus: p.campus,
          },
        ])
    );

    const result = page.items.map((f) => profilesMap.get(f[targetCol])).filter(Boolean);

    return NextResponse.json(
      {
        data: result,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
      },
      { headers: { 'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=60' } }
    );
  } catch (error) {
    console.error('Follow list route error:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
