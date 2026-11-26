import redis from './redis.js';
import { isValidUuid } from './pagination.js';

const LOCAL_MAX_KEYS = 2000;
const localCounters = {
  productViews: new Map(),
  productShares: new Map(),
  adViews: new Map(),
  adClicks: new Map(),
};

const LUA_HDRAIN = `
local entries = redis.call('HGETALL', KEYS[1])
if #entries > 0 then
  redis.call('DEL', KEYS[1])
end
return entries
`;

function bumpLocal(map, id, delta = 1) {
  if (map.size >= LOCAL_MAX_KEYS && !map.has(id)) return;
  map.set(id, (map.get(id) || 0) + delta);
}

function drainLocal(map) {
  const out = {};
  for (const [k, v] of map.entries()) {
    if (v > 0) out[k] = v;
  }
  map.clear();
  return out;
}

function parseHgetallResult(raw) {
  const out = {};
  if (!raw) return out;
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i += 2) {
      const k = raw[i];
      const v = Number(raw[i + 1] || 0);
      if (k && Number.isFinite(v) && v > 0) out[k] = v;
    }
    return out;
  }
  if (typeof raw === 'object') {
    for (const [k, val] of Object.entries(raw)) {
      const v = Number(val || 0);
      if (Number.isFinite(v) && v > 0) out[k] = v;
    }
  }
  return out;
}

async function drainRedisHash(key) {
  if (!redis) return {};
  try {
    const raw = await redis.eval(LUA_HDRAIN, [key], []);
    return parseHgetallResult(raw);
  } catch {
    try {
      const raw = await redis.hgetall(key);
      const parsed = parseHgetallResult(raw);
      if (Object.keys(parsed).length > 0) {
        await redis.del(key);
      }
      return parsed;
    } catch {
      return {};
    }
  }
}

export async function bufferProductView(productId, viewerKey = null) {
  if (!isValidUuid(productId)) return { buffered: false, deduped: false };
  const today = new Date().toISOString().slice(0, 10);

  if (!redis) {
    bumpLocal(localCounters.productViews, productId, 1);
    return { buffered: true, deduped: false };
  }

  try {
    if (viewerKey) {
      const dedupeKey = `dedupe:view:${productId}:${viewerKey}`;
      const acquired = await redis.set(dedupeKey, '1', { nx: true, ex: 300 });
      if (acquired !== 'OK') {
        return { buffered: false, deduped: true };
      }
    }

    const pipeline = redis.pipeline();
    pipeline.hincrby('wb:product:views', productId, 1);
    if (viewerKey) {
      const hllKey = `hll:product:views:${today}:${productId}`;
      pipeline.pfadd(hllKey, viewerKey);
      pipeline.expire(hllKey, 172_800);
    }
    await pipeline.exec();
    return { buffered: true, deduped: false };
  } catch {
    bumpLocal(localCounters.productViews, productId, 1);
    return { buffered: true, deduped: false };
  }
}

export async function bufferProductShare(productId) {
  if (!isValidUuid(productId)) return { buffered: false };
  if (!redis) {
    bumpLocal(localCounters.productShares, productId, 1);
    return { buffered: true };
  }
  try {
    await redis.hincrby('wb:product:shares', productId, 1);
    return { buffered: true };
  } catch {
    bumpLocal(localCounters.productShares, productId, 1);
    return { buffered: true };
  }
}

export async function bufferAdEvent(advertisementId, eventType, viewerKey = null) {
  if (!isValidUuid(advertisementId)) return { buffered: false };
  const isClick = eventType === 'click';
  const today = new Date().toISOString().slice(0, 10);

  if (!redis) {
    bumpLocal(isClick ? localCounters.adClicks : localCounters.adViews, advertisementId, 1);
    return { buffered: true };
  }

  try {
    if (!isClick && viewerKey) {
      const dedupeKey = `dedupe:adview:${advertisementId}:${viewerKey}`;
      const acquired = await redis.set(dedupeKey, '1', { nx: true, ex: 120 });
      if (acquired !== 'OK') {
        return { buffered: false, deduped: true };
      }
    }

    const pipeline = redis.pipeline();
    pipeline.hincrby(isClick ? 'wb:ad:clicks' : 'wb:ad:views', advertisementId, 1);
    pipeline.hincrby(`wb:ad:daily:${today}:${isClick ? 'clicks' : 'views'}`, advertisementId, 1);
    pipeline.expire(`wb:ad:daily:${today}:${isClick ? 'clicks' : 'views'}`, 259_200);
    await pipeline.exec();
    return { buffered: true, deduped: false };
  } catch {
    bumpLocal(isClick ? localCounters.adClicks : localCounters.adViews, advertisementId, 1);
    return { buffered: true };
  }
}

/**
 * Drains Redis + local write-behind buffers and flushes in single batched SQL RPC calls.
 */
export async function flushCountersToPostgres(adminSupabase) {
  if (!adminSupabase) {
    throw new Error('adminSupabase client is required to flush counters');
  }

  const [redisViews, redisShares, redisAdViews, redisAdClicks] = await Promise.all([
    drainRedisHash('wb:product:views'),
    drainRedisHash('wb:product:shares'),
    drainRedisHash('wb:ad:views'),
    drainRedisHash('wb:ad:clicks'),
  ]);

  const mergedViews = { ...drainLocal(localCounters.productViews) };
  for (const [id, count] of Object.entries(redisViews)) {
    mergedViews[id] = (mergedViews[id] || 0) + count;
  }

  const mergedShares = { ...drainLocal(localCounters.productShares) };
  for (const [id, count] of Object.entries(redisShares)) {
    mergedShares[id] = (mergedShares[id] || 0) + count;
  }

  const productIds = [...new Set([...Object.keys(mergedViews), ...Object.keys(mergedShares)])].filter(isValidUuid);
  let productsFlushed = 0;
  if (productIds.length > 0) {
    const viewDeltas = productIds.map((id) => mergedViews[id] || 0);
    const shareDeltas = productIds.map((id) => mergedShares[id] || 0);
    const { data, error } = await adminSupabase.rpc('flush_product_counters', {
      p_product_ids: productIds,
      p_view_deltas: viewDeltas,
      p_share_deltas: shareDeltas,
    });
    if (error) throw new Error(`flush_product_counters failed: ${error.message}`);
    productsFlushed = Number(data || productIds.length);
  }

  const mergedAdViews = { ...drainLocal(localCounters.adViews) };
  for (const [id, count] of Object.entries(redisAdViews)) {
    mergedAdViews[id] = (mergedAdViews[id] || 0) + count;
  }

  const mergedAdClicks = { ...drainLocal(localCounters.adClicks) };
  for (const [id, count] of Object.entries(redisAdClicks)) {
    mergedAdClicks[id] = (mergedAdClicks[id] || 0) + count;
  }

  const adIds = [...new Set([...Object.keys(mergedAdViews), ...Object.keys(mergedAdClicks)])].filter(isValidUuid);
  let adsFlushed = 0;
  if (adIds.length > 0) {
    const adViewDeltas = adIds.map((id) => mergedAdViews[id] || 0);
    const adClickDeltas = adIds.map((id) => mergedAdClicks[id] || 0);
    const { data, error } = await adminSupabase.rpc('flush_ad_counters', {
      p_ad_ids: adIds,
      p_view_deltas: adViewDeltas,
      p_click_deltas: adClickDeltas,
    });
    if (error) throw new Error(`flush_ad_counters failed: ${error.message}`);
    adsFlushed = Number(data || adIds.length);

    // Also flush today's daily rollup
    const today = new Date().toISOString().slice(0, 10);
    await adminSupabase.rpc('flush_ad_daily_stats', {
      p_ad_ids: adIds,
      p_dates: adIds.map(() => today),
      p_view_deltas: adViewDeltas,
      p_click_deltas: adClickDeltas,
    }).catch(() => {});
  }

  return {
    productsFlushed,
    adsFlushed,
    totalProductEvents: productIds.reduce((s, id) => s + (mergedViews[id] || 0) + (mergedShares[id] || 0), 0),
    totalAdEvents: adIds.reduce((s, id) => s + (mergedAdViews[id] || 0) + (mergedAdClicks[id] || 0), 0),
  };
}

// ----------------------------------------------------------------------------
// Per-User Redis Unread Message Hash Helpers (O(1) Unread Count)
// ----------------------------------------------------------------------------
const UNREAD_HASH_TTL = 86_400;

export async function incrementUserUnreadConv(userId, conversationId) {
  if (!redis || !isValidUuid(userId) || !isValidUuid(conversationId)) return;
  try {
    const key = `unread:msg:${userId}`;
    const pipeline = redis.pipeline();
    pipeline.hincrby(key, conversationId, 1);
    pipeline.expire(key, UNREAD_HASH_TTL);
    await pipeline.exec();
  } catch {
    // Non-fatal
  }
}

export async function clearUserUnreadConv(userId, conversationId) {
  if (!redis || !isValidUuid(userId) || !isValidUuid(conversationId)) return;
  try {
    await redis.hdel(`unread:msg:${userId}`, conversationId);
  } catch {
    // Non-fatal
  }
}

export async function seedUserUnreadHash(userId, unreadMap = {}) {
  if (!redis || !isValidUuid(userId)) return;
  const key = `unread:msg:${userId}`;
  try {
    const entries = Object.entries(unreadMap).filter(([, v]) => Number(v) > 0);
    await redis.del(key);
    if (entries.length > 0) {
      const payload = Object.fromEntries(entries.map(([k, v]) => [k, Number(v)]));
      const pipeline = redis.pipeline();
      pipeline.hset(key, payload);
      pipeline.expire(key, UNREAD_HASH_TTL);
      await pipeline.exec();
    } else {
      const pipeline = redis.pipeline();
      pipeline.hset(key, { __seeded: 0 });
      pipeline.expire(key, 300);
      await pipeline.exec();
    }
  } catch {
    // Non-fatal
  }
}

export async function getUserUnreadSummaryFromRedis(userId) {
  if (!redis || !isValidUuid(userId)) return null;
  try {
    const raw = await redis.hgetall(`unread:msg:${userId}`);
    if (!raw || typeof raw !== 'object' || Object.keys(raw).length === 0) {
      return null;
    }
    const unreadConversations = [];
    for (const [convId, count] of Object.entries(raw)) {
      if (convId !== '__seeded' && Number(count) > 0) {
        unreadConversations.push(convId);
      }
    }
    return {
      unreadCount: unreadConversations.length,
      unreadConversations,
    };
  } catch {
    return null;
  }
}
