import crypto from 'crypto';
import { createReadReplicaClient } from '../utils/supabase/public.js';
import { interleavePromotedListings, getFairRotatedPromotions } from '../utils/promotionAlgorithm.js';
import { getOrSetSWR, getCacheNamespaceVersion } from './cache.js';
import { applyKeysetPagination, decodeCursor, encodeCursor } from './pagination.js';
import { isSearchEngineConfigured, searchProductsWithEngine } from './searchEngine.js';
import { cacheProductCards, getFeedFromZSet } from './feedEngine.js';
import { buildCdnImageUrl } from './r2.js';

export function sanitizeTextParam(val) {
  if (!val || typeof val !== 'string') return '';
  return val
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, 160);
}

const PRODUCT_CARD_SELECT = `
  id,
  title,
  price,
  image_url,
  images,
  condition,
  campus,
  category,
  seller_id,
  is_boosted,
  is_featured,
  status,
  created_at,
  views_count,
  likes_count,
  advertisements(id, status, start_date, end_date)
`;

function decorateProductCard(product, now = new Date()) {
  const activeAd = Array.isArray(product.advertisements)
    ? product.advertisements.find(
        (ad) =>
          ad.status === 'Active' &&
          new Date(ad.start_date) <= now &&
          new Date(ad.end_date) >= now
      )
    : null;
  const { advertisements, ...rest } = product;
  return {
    ...rest,
    image_url: buildCdnImageUrl(rest.image_url, 'card'),
    advertisement_id: activeAd?.id || null,
  };
}

function finalizeFeedPage({ items = [], hasMore = false, nextCursor = null, campus = '', sort = 'newest', source = 'postgres' }) {
  const now = new Date();
  const decorated = items.map((p) => decorateProductCard(p, now));
  const isExplicitSort = sort === 'price-low' || sort === 'price-high' || sort === 'oldest';
  let products = decorated;

  if (!isExplicitSort) {
    const promoted = decorated.filter((p) => p.advertisement_id || p.is_boosted || p.is_featured);
    const organic = decorated.filter((p) => !p.advertisement_id && !p.is_boosted && !p.is_featured);

    const rotatedPromoted = getFairRotatedPromotions(promoted, {
      userCampus: campus,
      windowMinutes: 30,
      seedOffset: 10,
    });

    products = interleavePromotedListings(organic, rotatedPromoted, {
      firstAdIndex: 0,
      interval: 4,
    });
  }

  return {
    products,
    hasMore: Boolean(hasMore),
    nextCursor: nextCursor || null,
    source,
    error: null,
  };
}

function computeCacheHash(params) {
  return crypto.createHash('sha256').update(JSON.stringify(params)).digest('hex').slice(0, 20);
}

/**
 * 3-Tier Scalable Marketplace Feed & Search Fetcher:
 *   1. Dedicated Search Engine (Meilisearch / Typesense HA) when search query or complex facets present
 *   2. Precomputed Redis ZSET candidate lists + MGET product card hydration for default/campus/category feeds
 *   3. Read-Replica Postgres FTS (`search_products_fts`) & keyset cursor pagination (zero ILIKE/OFFSET scans)
 */
export async function getMarketplaceProducts({
  page = 1,
  cursor = null,
  limit = 12,
  search = '',
  campus = '',
  category = '',
  condition = '',
  minPrice = null,
  maxPrice = null,
  sort = 'newest',
  staticSafe = false,
} = {}) {
  try {
    const supabase = createReadReplicaClient();

    const pageNum = Math.max(1, Math.min(100, parseInt(page, 10) || 1));
    const limitNum = Math.max(1, Math.min(50, parseInt(limit, 10) || 12));
    const decodedCursor = cursor ? decodeCursor(cursor) : null;

    const searchQuery = sanitizeTextParam(search);
    const campusQuery = sanitizeTextParam(campus);

    const categories = (Array.isArray(category) ? category : String(category || '').split(','))
      .map((c) => sanitizeTextParam(c))
      .filter(Boolean)
      .slice(0, 20);

    const conditions = (Array.isArray(condition) ? condition : String(condition || '').split(','))
      .map((c) => sanitizeTextParam(c))
      .filter(Boolean)
      .slice(0, 10);

    const minPriceRaw = typeof minPrice === 'number' ? minPrice : parseFloat(minPrice);
    const maxPriceRaw = typeof maxPrice === 'number' ? maxPrice : parseFloat(maxPrice);
    const minPriceVal = Number.isFinite(minPriceRaw) && minPriceRaw >= 0 ? minPriceRaw : null;
    const maxPriceVal = Number.isFinite(maxPriceRaw) && maxPriceRaw >= 0 ? maxPriceRaw : null;
    const sortOption = ['newest', 'oldest', 'price-low', 'price-high', 'trending'].includes(sort)
      ? sort
      : 'newest';

    // Tier 1: Dedicated Search Engine (sub-20ms full-text + facets, never caches arbitrary user queries in Redis)
    if ((searchQuery || conditions.length > 1 || categories.length > 1) && isSearchEngineConfigured()) {
      const offset = decodedCursor ? 0 : (pageNum - 1) * limitNum;
      const engineRes = await searchProductsWithEngine({
        query: searchQuery,
        campus: campusQuery,
        categories,
        conditions,
        minPrice: minPriceVal,
        maxPrice: maxPriceVal,
        sort: sortOption,
        offset,
        limit: limitNum,
      });

      if (engineRes && Array.isArray(engineRes.hits)) {
        const last = engineRes.hits[engineRes.hits.length - 1];
        const nextCursor =
          engineRes.hasMore && last
            ? encodeCursor({
                createdAt: last.created_at,
                id: last.id,
                sortValue: sortOption.startsWith('price-') ? last.price : null,
              })
            : null;

        return finalizeFeedPage({
          items: engineRes.hits,
          hasMore: engineRes.hasMore,
          nextCursor,
          campus: campusQuery,
          sort: sortOption,
          source: engineRes.engine,
        });
      }
    }

    // Tier 2: O(1) Redis ZSET Feed for browseable default/campus/category feeds (no full-text search)
    const canUseZSet =
      !searchQuery &&
      conditions.length === 0 &&
      minPriceVal === null &&
      maxPriceVal === null &&
      categories.length <= 1 &&
      (sortOption === 'newest' || sortOption === 'trending');

    if (canUseZSet) {
      const zsetRes = await getFeedFromZSet({
        campus: campusQuery,
        category: categories[0] || '',
        sort: sortOption,
        cursor: decodedCursor,
        page: pageNum,
        limit: limitNum,
        supabase,
        staticSafe,
      });

      if (zsetRes && zsetRes.products.length > 0) {
        return finalizeFeedPage({
          items: zsetRes.products,
          hasMore: zsetRes.hasMore,
          nextCursor: zsetRes.nextCursor,
          campus: campusQuery,
          sort: sortOption,
          source: 'redis-zset',
        });
      }
    }

    // Tier 3: Read-Replica Postgres FTS / Keyset Query (zero ILIKE '%...%')
    const runDbFetch = async () => {
      if (searchQuery) {
        const { data: ftsRows, error: ftsError } = await supabase.rpc('search_products_fts', {
          p_query: searchQuery,
          p_campus: campusQuery || null,
          p_categories: categories.length > 0 ? categories : null,
          p_conditions: conditions.length > 0 ? conditions : null,
          p_min_price: minPriceVal,
          p_max_price: maxPriceVal,
          p_sort: sortOption,
          p_cursor_ts: decodedCursor?.createdAt || null,
          p_cursor_id: decodedCursor?.id || null,
          p_cursor_price:
            decodedCursor?.sortValue !== null && decodedCursor?.sortValue !== undefined
              ? Number(decodedCursor.sortValue)
              : null,
          p_limit: limitNum,
        });

        if (!ftsError && Array.isArray(ftsRows)) {
          const hasMore = ftsRows.length > limitNum;
          const items = hasMore ? ftsRows.slice(0, limitNum) : ftsRows;
          const last = items[items.length - 1];
          const nextCursor =
            hasMore && last
              ? encodeCursor({
                  createdAt: last.created_at,
                  id: last.id,
                  sortValue: sortOption.startsWith('price-') ? last.price : null,
                })
              : null;
          return { items, hasMore, nextCursor, source: 'postgres-fts' };
        }
      }

      let query = supabase
        .from('products')
        .select(PRODUCT_CARD_SELECT)
        .eq('status', 'Active');

      if (categories.length === 1) {
        query = query.eq('category', categories[0]);
      } else if (categories.length > 1) {
        query = query.in('category', categories);
      }

      if (conditions.length === 1) {
        query = query.eq('condition', conditions[0]);
      } else if (conditions.length > 1) {
        query = query.in('condition', conditions);
      }

      if (minPriceVal !== null) query = query.gte('price', minPriceVal);
      if (maxPriceVal !== null) query = query.lte('price', maxPriceVal);
      if (campusQuery) {
        query = query.eq('campus_normalized', campusQuery.toLowerCase());
      }

      let sortCol = 'created_at';
      let direction = 'desc';
      if (sortOption === 'oldest') {
        sortCol = 'created_at';
        direction = 'asc';
      } else if (sortOption === 'price-low') {
        sortCol = 'price';
        direction = 'asc';
      } else if (sortOption === 'price-high') {
        sortCol = 'price';
        direction = 'desc';
      }

      query = query
        .order(sortCol, { ascending: direction === 'asc' })
        .order('id', { ascending: direction === 'asc' });

      if (decodedCursor) {
        query = applyKeysetPagination(query, decodedCursor, { direction, sortColumn: sortCol });
        query = query.limit(limitNum + 1);
      } else {
        const from = (pageNum - 1) * limitNum;
        query = query.range(from, from + limitNum);
      }

      let { data: rows, error } = await query;

      // Fallback if campus_normalized hasn't been migrated in an environment yet
      if (error && error.message?.includes('campus_normalized')) {
        let retryQuery = supabase
          .from('products')
          .select(PRODUCT_CARD_SELECT)
          .eq('status', 'Active')
          .ilike('campus', campusQuery)
          .order(sortCol, { ascending: direction === 'asc' })
          .order('id', { ascending: direction === 'asc' })
          .limit(limitNum + 1);
        const retryRes = await retryQuery;
        rows = retryRes.data;
        error = retryRes.error;
      }

      if (error) {
        throw new Error(error.message || 'Failed to retrieve listings');
      }

      const list = Array.isArray(rows) ? rows : [];
      const hasMore = list.length > limitNum;
      const items = hasMore ? list.slice(0, limitNum) : list;
      const last = items[items.length - 1];
      const nextCursor =
        hasMore && last
          ? encodeCursor({
              createdAt: last.created_at,
              id: last.id,
              sortValue: sortCol !== 'created_at' ? last[sortCol] : null,
            })
          : null;

      void cacheProductCards(items).catch(() => {});
      return { items, hasMore, nextCursor, source: 'postgres-replica' };
    };

    // Never cache arbitrary search queries in Redis (prevents cache-key explosion)
    if (searchQuery) {
      const res = await runDbFetch();
      return finalizeFeedPage({
        ...res,
        campus: campusQuery,
        sort: sortOption,
      });
    }

    const nsVersion = await getCacheNamespaceVersion('marketplace:feed', { staticSafe });
    const cacheHash = computeCacheHash({
      page: decodedCursor ? null : pageNum,
      cursor: cursor || null,
      limit: limitNum,
      campus: campusQuery.toLowerCase(),
      categories,
      conditions,
      minPrice: minPriceVal,
      maxPrice: maxPriceVal,
      sort: sortOption,
    });

    const cachedResult = await getOrSetSWR(
      `marketplace:feed:v3:${nsVersion}:${cacheHash}`,
      runDbFetch,
      {
        ttlSeconds: 20,
        staleSeconds: 60,
        staticSafe,
      }
    );

    return finalizeFeedPage({
      ...cachedResult,
      campus: campusQuery,
      sort: sortOption,
    });
  } catch (err) {
    console.error('[getMarketplaceProducts] Unexpected error:', err);
    return {
      products: [],
      hasMore: false,
      nextCursor: null,
      source: 'error',
      error: err.message || 'An unexpected error occurred',
    };
  }
}
