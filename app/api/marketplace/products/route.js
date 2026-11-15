import { NextResponse } from 'next/server';
import { getMarketplaceProducts } from '@/lib/marketplaceFeed';

export async function GET(request) {
    const { searchParams } = new URL(request.url);

    const page = searchParams.get('page') || '1';
    const limit = searchParams.get('limit') || '12';
    const search = searchParams.get('search') || '';
    const campus = searchParams.get('campus') || '';
    const category = searchParams.get('category') || '';
    const condition = searchParams.get('condition') || '';
    const minPrice = searchParams.get('minPrice');
    const maxPrice = searchParams.get('maxPrice');
    const sort = searchParams.get('sort') || 'newest';

    const result = await getMarketplaceProducts({
        page,
        limit,
        search,
        campus,
        category,
        condition,
        minPrice,
        maxPrice,
        sort,
    });

    if (result.error) {
        return NextResponse.json(result, {
            status: 500,
            headers: { 'Cache-Control': 'no-store' },
        });
    }

    return NextResponse.json(result, {
        headers: {
            'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=120',
        },
    });
}
