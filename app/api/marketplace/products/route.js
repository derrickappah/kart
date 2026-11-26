import { NextResponse } from 'next/server';
import { getMarketplaceProducts } from '@/lib/marketplaceFeed';
import { enforceRateLimit } from '@/lib/rateLimit';

export async function GET(request) {
  const { searchParams } = new URL(request.url);

  const page = searchParams.get('page') || '1';
  const cursor = searchParams.get('cursor') || null;
  const limit = searchParams.get('limit') || '12';
  const search = searchParams.get('search') || '';
  const campus = searchParams.get('campus') || '';
  const category = searchParams.get('category') || '';
  const condition = searchParams.get('condition') || '';
  const minPrice = searchParams.get('minPrice');
  const maxPrice = searchParams.get('maxPrice');
  const sort = searchParams.get('sort') || 'newest';

  if (search && search.trim().length > 0) {
    const rl = await enforceRateLimit(request, 'search');
    if (!rl.allowed) return rl.response;
  }

  const result = await getMarketplaceProducts({
    page,
    cursor,
    limit,
    search,
    campus,
    category,
    condition,
    minPrice,
    maxPrice,
    sort,
    staticSafe: false,
  });

  if (result.error) {
    return NextResponse.json(result, {
      status: 500,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const isCdnCacheable = !search;
  return NextResponse.json(result, {
    headers: {
      'Cache-Control': isCdnCacheable
        ? 'public, s-maxage=15, stale-while-revalidate=60'
        : 'public, s-maxage=5, stale-while-revalidate=15',
    },
  });
}
