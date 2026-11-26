import { NextResponse } from 'next/server';
import { createReadReplicaClient } from '@/utils/supabase/public';
import { getOrSetSWR } from '@/lib/cache';
import { isValidUuid } from '@/lib/pagination';
import { buildCdnImageUrl } from '@/lib/r2';

export async function GET(_request, { params }) {
  try {
    const { id } = await params;
    if (!isValidUuid(id)) {
      return NextResponse.json({ error: 'Invalid profile ID' }, { status: 400 });
    }

    const profile = await getOrSetSWR(
      `profile:public:v2:${id}`,
      async () => {
        const supabase = createReadReplicaClient();
        const { data, error } = await supabase
          .from('profiles')
          .select(
            'id, display_name, full_name, username, avatar_url, bio, campus, instagram, snapchat, is_verified, banned, average_rating, total_reviews, followers_count, following_count, created_at'
          )
          .eq('id', id)
          .maybeSingle();

        if (error) {
          throw new Error(error.message);
        }
        if (!data || data.banned) {
          return null;
        }
        return {
          ...data,
          avatar_url: buildCdnImageUrl(data.avatar_url, 'avatar'),
        };
      },
      { ttlSeconds: 120, staleSeconds: 300 }
    );

    if (!profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }

    return NextResponse.json(
      { profile },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=120',
        },
      }
    );
  } catch (err) {
    console.error('[API /profiles/[id]] Error:', err?.message || err);
    return NextResponse.json(
      { error: 'Failed to load profile' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
