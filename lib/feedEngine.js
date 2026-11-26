import redis, { redisStatic } from './redis.js';
import { encodeCursor, decodeCursor } from './pagination.js';

const PRODUCT_CARD_TTL_SEC = 300;
const ZSET_MAX_ITEMS = 2000;

export function slugifyKeyPart(val) {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function computeTrendingScore(product, nowMs = Date.now()) {
  const createdMs = product?.created_at ? new Date(product.created_at).getTime() : nowMs;
  const ageHours = Math.max(0, (nowMs - createdMs) / 3_600_000);
  const views = Number(product?.views_count || 0);
  const likes = Number(product?.likes_count || 0);
  const shares = Number(product?.shares_count || 0);
  const promoBoost = product?.is_featured ? 150 : product?.is_boosted ? 65 : 0;
  const engagement = Math.log10(1 + views + likes * 3 + shares * 5) * 40;
  const recency = 100 / Math.pow(ageHours + 2, 0.7);
  return Math.round((promoBoost + engagement + recency) * 1000) / 1000;
}

export function getFeedZSetKey({ campus = '', category = '', sort = 'newest' } = {}) {
  const mode = sort === 'trending' ? 'trending' : 'newest';
  if (campus && !category) return `feed:zset:campus:${slugifyKeyPart(campus)}:${mode}`;
  if (category && !campus) return `feed:zset:category:${slugifyKeyPart(category)}:${mode}`;
  if (!campus && !category) return `feed:zset:global:${mode}`;
  return null;
}

export async function cacheProductCards(products = []) {
  if (!redis || !Array.isArray(products) || products.length === 0) return;
  try {
    const pipeline = redis.pipeline();
    for (const product of products) {
      if (!product?.id) continue;
      pipeline.set(`product:card:v1:${product.id}`, product, { ex: PRODUCT_CARD_TTL_SEC });
    }
    await pipeline.exec();
  } catch {
    // Non-fatal warm failure
  }
}

/**
 * O(1) Redis ZSET candidate retrieval + cached product card MGET hydration.
 * Returns null on cold ZSET miss so caller transparently falls back to DB/Search.
 */
export async function getFeedFromZSet({
  campus = '',
  category = '',
  sort = 'newest',
  cursor = null,
  page = 1,
  limit = 12,
  supabase = null,
  staticSafe = false,
} = {}) {
  const client = staticSafe ? (redisStatic || redis) : redis;
  const zsetKey = getFeedZSetKey({ campus, category, sort });
  if (!client || !zsetKey) return null;

  const safeLimit = Math.max(1, Math.min(50, Number(limit) || 12));
  const decoded = typeof cursor === 'string' ? decodeCursor(cursor) : cursor;

  try {
    let ids;
    if (decoded?.sortValue !== null && decoded?.sortValue !== undefined) {
      const maxScore = `(${Number(decoded.sortValue)}`;
      ids = await client.zrange(zsetKey, maxScore, '-inf', {
        byScore: true,
        rev: true,
        offset: 0,
        count: safeLimit + 1,
      });
    } else if (decoded?.createdAt && sort !== 'trending') {
      const maxScore = `(${new Date(decoded.createdAt).getTime()}`;
      ids = await client.zrange(zsetKey, maxScore, '-inf', {
        byScore: true,
        rev: true,
        offset: 0,
        count: safeLimit + 1,
      });
    } else {
      const safePage = Math.max(1, Math.min(100, Number(page) || 1));
      const start = (safePage - 1) * safeLimit;
      const stop = start + safeLimit;
      ids = await client.zrange(zsetKey, start, stop, { rev: true });
    }

    if (!Array.isArray(ids) || ids.length === 0) {
      return null;
    }

    const hasMore = ids.length > safeLimit;
    const targetIds = hasMore ? ids.slice(0, safeLimit) : ids;

    const cardKeys = targetIds.map((id) => `product:card:v1:${id}`);
    const cachedCards = await client.mget(...cardKeys);
    const cardMap = new Map();
    const missingIds = [];

    for (let i = 0; i < targetIds.length; i++) {
      const card = cachedCards?.[i];
      if (card && card.id) {
        cardMap.set(targetIds[i], card);
      } else {
        missingIds.push(targetIds[i]);
      }
    }

    if (missingIds.length > 0 && supabase) {
      const { data: rows } = await supabase
        .from('products')
        .select('id, title, price, image_url, images, condition, campus, category, seller_id, is_boosted, is_featured, status, created_at, views_count, likes_count')
        .in('id', missingIds)
        .eq('status', 'Active');

      if (Array.isArray(rows) && rows.length > 0) {
        for (const r of rows) {
          cardMap.set(r.id, r);
        }
        await cacheProductCards(rows);
      }
    }

    const products = targetIds.map((id) => cardMap.get(id)).filter((p) => p && p.status === 'Active');
    if (products.length === 0) return null;

    const last = products[products.length - 1];
    const nextCursor = hasMore && last
      ? encodeCursor({
          createdAt: last.created_at,
          id: last.id,
          sortValue: sort === 'trending' ? computeTrendingScore(last) : new Date(last.created_at).getTime(),
        })
      : null;

    return {
      products,
      hasMore,
      nextCursor,
      source: 'redis-zset',
    };
  } catch {
    return null;
  }
}

/**
 * Rebuilds global, top campus, category, and promoted Redis ZSET candidate lists.
 */
export async function rebuildFeedZSets(supabase, { limitPerFeed = 500 } = {}) {
  if (!redis || !supabase) {
    return { rebuilt: false, reason: 'Redis or Supabase client unavailable' };
  }

  const safeLimit = Math.max(50, Math.min(ZSET_MAX_ITEMS, Number(limitPerFeed) || 500));
  const { data: products, error } = await supabase
    .from('products')
    .select('id, title, price, image_url, images, condition, campus, category, seller_id, is_boosted, is_featured, status, created_at, views_count, likes_count, shares_count')
    .eq('status', 'Active')
    .order('created_at', { ascending: false })
    .limit(safeLimit);

  if (error) {
    throw new Error(`Failed loading products for ZSET rebuild: ${error.message}`);
  }

  const list = products || [];
  await cacheProductCards(list);

  const nowMs = Date.now();
  const buckets = new Map();

  const pushToBucket = (key, score, id) => {
    if (!key) return;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ score, member: id });
  };

  for (const p of list) {
    const newestScore = p.created_at ? new Date(p.created_at).getTime() : nowMs;
    const trendingScore = computeTrendingScore(p, nowMs);

    pushToBucket('feed:zset:global:newest', newestScore, p.id);
    pushToBucket('feed:zset:global:trending', trendingScore, p.id);

    if (p.campus) {
      const slug = slugifyKeyPart(p.campus);
      if (slug) {
        pushToBucket(`feed:zset:campus:${slug}:newest`, newestScore, p.id);
        pushToBucket(`feed:zset:campus:${slug}:trending`, trendingScore, p.id);
      }
    }

    if (p.category) {
      const catSlug = slugifyKeyPart(p.category);
      if (catSlug) {
        pushToBucket(`feed:zset:category:${catSlug}:newest`, newestScore, p.id);
      }
    }

    if (p.is_featured || p.is_boosted) {
      pushToBucket('feed:zset:promoted:active', trendingScore, p.id);
    }
  }

  const pipeline = redis.pipeline();
  for (const [key, items] of buckets.entries()) {
    const tmpKey = `${key}:tmp`;
    pipeline.del(tmpKey);
    const args = [];
    for (const it of items) {
      args.push({ score: it.score, member: it.member });
    }
    if (args.length > 0) {
      pipeline.zadd(tmpKey, ...args);
      pipeline.rename(tmpKey, key);
      pipeline.expire(key, 600);
    }
  }
  await pipeline.exec();

  return {
    rebuilt: true,
    productsIndexed: list.length,
    zsetsUpdated: buckets.size,
  };
}
