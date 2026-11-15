export const RECOMMENDATION_BADGES = {
  trending: {
    key: 'trending',
    label: 'Trending',
    type: 'flame',
  },
  popular: {
    key: 'popular',
    label: 'Popular',
    type: 'image',
    src: '/badges/popular.png',
  },
  new: {
    key: 'new',
    label: 'New Arrival',
    type: 'image',
    src: '/badges/fresh.png',
  },
  top_pick: {
    key: 'top_pick',
    label: 'Top Pick',
    type: 'image',
    src: '/badges/top-pick.png',
  },
};

function toTimestampMs(dateValue) {
  if (!dateValue) return 0;
  const parsed = new Date(dateValue).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Deterministically assigns a recommendation status badge ('trending', 'popular',
 * 'new', or 'top_pick') to each product in the Recommended for You grid.
 * Uses relative cohort rankings so SSR/ISR hydration stays completely pure.
 *
 * @param {Array<object>} products
 * @returns {Map<string, { key: string, label: string, type: 'flame'|'image', src?: string }>}
 */
export function getRecommendedBadgeMap(products = []) {
  const badgeMap = new Map();
  if (!Array.isArray(products) || products.length === 0) {
    return badgeMap;
  }

  const referenceNowMs = products.reduce((maxMs, product) => {
    const ts = toTimestampMs(product?.created_at);
    return ts > maxMs ? ts : maxMs;
  }, 0);

  const metrics = products.map((product, index) => {
    const createdAtMs = toTimestampMs(product?.created_at);
    const ageHours = createdAtMs > 0 && referenceNowMs > 0
      ? Math.max(2, (referenceNowMs - createdAtMs) / 3_600_000)
      : 720;

    const views = Number(product?.views_count) || 0;
    const likes = Number(product?.likes_count) || 0;
    const shares = Number(product?.shares_count) || 0;
    const popularityScore = views + likes * 5 + shares * 8;
    const trendingScore = (popularityScore + 1) / ageHours;

    return {
      id: product?.id ?? `idx-${index}`,
      index,
      createdAtMs,
      popularityScore,
      trendingScore,
      isBoosted: Boolean(product?.is_boosted),
      isFeaturedOrVerified: Boolean(product?.is_featured || product?.seller?.is_verified),
    };
  });

  const trendingOrder = [...metrics].sort(
    (a, b) =>
      Number(b.isBoosted) - Number(a.isBoosted) ||
      b.trendingScore - a.trendingScore ||
      b.createdAtMs - a.createdAtMs ||
      a.index - b.index
  );

  const popularOrder = [...metrics].sort(
    (a, b) =>
      b.popularityScore - a.popularityScore ||
      b.createdAtMs - a.createdAtMs ||
      a.index - b.index
  );

  const newestOrder = [...metrics].sort(
    (a, b) =>
      b.createdAtMs - a.createdAtMs ||
      b.trendingScore - a.trendingScore ||
      a.index - b.index
  );

  const trendingRank = new Map(trendingOrder.map((item, rank) => [item.id, rank]));
  const popularRank = new Map(popularOrder.map((item, rank) => [item.id, rank]));
  const newestRank = new Map(newestOrder.map((item, rank) => [item.id, rank]));

  const count = metrics.length;
  const trendingCutoff = Math.max(1, Math.ceil(count * 0.25));
  const popularCutoff = Math.ceil(count * 0.55);
  const newestCutoff = Math.ceil(count * 0.65);

  for (const item of metrics) {
    const tRank = trendingRank.get(item.id) ?? count;
    const pRank = popularRank.get(item.id) ?? count;
    const nRank = newestRank.get(item.id) ?? count;

    let badgeKey;
    if (item.isBoosted || tRank < trendingCutoff) {
      badgeKey = 'trending';
    } else if (item.popularityScore > 0 && pRank < popularCutoff) {
      badgeKey = 'popular';
    } else if (item.isFeaturedOrVerified) {
      badgeKey = 'top_pick';
    } else if (nRank < newestCutoff) {
      badgeKey = 'new';
    } else {
      badgeKey = pRank % 2 === 0 ? 'popular' : 'top_pick';
    }

    badgeMap.set(item.id, RECOMMENDATION_BADGES[badgeKey]);
  }

  return badgeMap;
}
