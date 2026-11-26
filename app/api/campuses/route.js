import { NextResponse } from 'next/server';
import { createReadReplicaClient } from '@/utils/supabase/public';
import { getOrSetSWR } from '@/lib/cache';

export async function GET() {
  try {
    const campuses = await getOrSetSWR(
      'campuses:all:v1',
      async () => {
        const supabase = createReadReplicaClient();
        const { data, error } = await supabase
          .from('campus_locations')
          .select('id, name, abbreviation, region')
          .order('name', { ascending: true })
          .limit(500);

        if (error) {
          throw new Error(error.message);
        }
        return data || [];
      },
      { ttlSeconds: 600, staleSeconds: 1800 }
    );

    return NextResponse.json(
      { campuses },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        },
      }
    );
  } catch (err) {
    console.error('[API /campuses] Error:', err?.message || err);
    return NextResponse.json(
      { campuses: [], error: 'Failed to load campuses' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
