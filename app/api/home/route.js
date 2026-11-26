import { NextResponse } from 'next/server';
import { createReadReplicaClient } from '@/utils/supabase/public';
import { getOrSetSWR, getCacheNamespaceVersion } from '@/lib/cache';
import { getFairRotatedPromotions, getDivergentFeaturedPromotions, getFairTimeSeed } from '@/utils/promotionAlgorithm';
import { seededShuffle } from '@/utils/formatters';
import { topFourCategories } from '@/utils/categories';
import { buildCdnImageUrl } from '@/lib/r2';

export async function GET() {
  try {
    const ns = await getCacheNamespaceVersion('home');
    const bundle = await getOrSetSWR(
      `home:payload:v2:${ns}`,
      async () => {
        const supabase = createReadReplicaClient();
        const nowIso = new Date().toISOString();

        const [adsRes, latestRes] = await Promise.all([
          supabase
            .from('advertisements')
            .select(`
              id,
              ad_type,
              product:products!inner(
                id, title, price, image_url, images, condition, campus, category,
                seller_id, is_boosted, is_featured, status, created_at, views_count, likes_count,
                seller:profiles(display_name, avatar_url, is_verified)
              )
            `)
            .eq('status', 'Active')
            .eq('product.status', 'Active')
            .lte('start_date', nowIso)
            .gte('end_date', nowIso)
            .limit(40),
          supabase
            .from('products')
            .select(`
              id, title, price, image_url, images, condition, campus, category,
              seller_id, is_boosted, is_featured, status, created_at, views_count, likes_count,
              seller:profiles(display_name, avatar_url, is_verified)
            `)
            .eq('status', 'Active')
            .order('created_at', { ascending: false })
            .limit(24),
        ]);

        const activeAds = (adsRes.data || [])
          .filter((ad) => ad?.product?.id)
          .map((ad) => ({
            ...ad.product,
            image_url: buildCdnImageUrl(ad.product.image_url, 'card'),
            advertisement_id: ad.id,
            ad_type: ad.ad_type,
          }));

        const latestRaw = (latestRes.data || []).map((p) => ({
          ...p,
          image_url: buildCdnImageUrl(p.image_url, 'card'),
        }));

        const bannerCandidates = activeAds.filter(
          (ad) => ad.ad_type === 'Featured' || ad.ad_type === 'Campus Ad'
        );
        const bannerProducts = getFairRotatedPromotions(bannerCandidates, {
          windowMinutes: 30,
          seedOffset: 0,
        }).slice(0, 5);

        const featuredProducts = getDivergentFeaturedPromotions(activeAds, bannerProducts, {
          windowMinutes: 30,
          seedOffset: 1,
        });

        const latestProducts = seededShuffle(latestRaw, getFairTimeSeed(30, 2));
        const heroProducts =
          bannerProducts.length > 0
            ? bannerProducts
            : featuredProducts.length > 0
              ? featuredProducts.slice(0, 5)
              : latestProducts.slice(0, 5);

        return {
          heroProducts,
          featuredProducts,
          latestProducts,
          categories: topFourCategories,
          generatedAt: new Date().toISOString(),
        };
      },
      { ttlSeconds: 60, staleSeconds: 180 }
    );

    return NextResponse.json(bundle, {
      headers: {
        'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=120',
      },
    });
  } catch (err) {
    console.error('[API /home] Error:', err?.message || err);
    return NextResponse.json(
      { error: 'Failed to load home feed' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
