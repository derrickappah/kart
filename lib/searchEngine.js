const ENGINE_TIMEOUT_MS = 300;
const CIRCUIT_BREAKER_THRESHOLD = 3;
const CIRCUIT_BREAKER_COOLDOWN_MS = 30_000;

let consecutiveFailures = 0;
let circuitOpenUntil = 0;

function getSearchConfig() {
  const engine = (process.env.SEARCH_ENGINE || '').trim().toLowerCase();
  const meiliUrl = (process.env.MEILISEARCH_HOST || '').replace(/\/+$/, '');
  const meiliKey = process.env.MEILISEARCH_API_KEY || '';
  const typesenseUrl = (process.env.TYPESENSE_HOST || '').replace(/\/+$/, '');
  const typesenseKey = process.env.TYPESENSE_API_KEY || '';
  const indexName = process.env.SEARCH_INDEX_NAME || 'kart_products';

  if (engine === 'typesense' || (!engine && typesenseUrl)) {
    return {
      provider: 'typesense',
      host: typesenseUrl,
      apiKey: typesenseKey,
      indexName,
      configured: Boolean(typesenseUrl && typesenseKey),
    };
  }

  return {
    provider: 'meilisearch',
    host: meiliUrl,
    apiKey: meiliKey,
    indexName,
    configured: Boolean(meiliUrl && meiliKey),
  };
}

export function isSearchEngineConfigured() {
  return getSearchConfig().configured && Date.now() >= circuitOpenUntil;
}

function recordFailure() {
  consecutiveFailures += 1;
  if (consecutiveFailures >= CIRCUIT_BREAKER_THRESHOLD) {
    circuitOpenUntil = Date.now() + CIRCUIT_BREAKER_COOLDOWN_MS;
  }
}

function recordSuccess() {
  consecutiveFailures = 0;
  circuitOpenUntil = 0;
}

function sanitizeFilterString(val) {
  return String(val || '').replace(/["\\`]/g, '').trim().slice(0, 120);
}

function buildFilterExpression({ campus, categories, conditions, minPrice, maxPrice }) {
  const clauses = ['status = "Active"'];

  if (campus) {
    clauses.push(`campus_normalized = "${sanitizeFilterString(campus).toLowerCase()}"`);
  }
  if (Array.isArray(categories) && categories.length > 0) {
    const vals = categories.map((c) => `"${sanitizeFilterString(c)}"`).join(', ');
    clauses.push(`category IN [${vals}]`);
  }
  if (Array.isArray(conditions) && conditions.length > 0) {
    const vals = conditions.map((c) => `"${sanitizeFilterString(c)}"`).join(', ');
    clauses.push(`condition IN [${vals}]`);
  }
  if (minPrice !== null && minPrice !== undefined && Number.isFinite(Number(minPrice))) {
    clauses.push(`price >= ${Number(minPrice)}`);
  }
  if (maxPrice !== null && maxPrice !== undefined && Number.isFinite(Number(maxPrice))) {
    clauses.push(`price <= ${Number(maxPrice)}`);
  }

  return clauses.join(' AND ');
}

export function mapProductToSearchDoc(product) {
  if (!product?.id) return null;
  const createdTs = product.created_at ? new Date(product.created_at).getTime() : Date.now();
  return {
    id: product.id,
    title: product.title || '',
    description: (product.description || '').slice(0, 1500),
    price: Number(product.price || 0),
    category: product.category || '',
    condition: product.condition || '',
    campus: product.campus || '',
    campus_normalized: (product.campus || '').trim().toLowerCase(),
    image_url: product.image_url || (Array.isArray(product.images) ? product.images[0] : null) || null,
    images: Array.isArray(product.images) ? product.images.slice(0, 8) : [],
    seller_id: product.seller_id || null,
    is_boosted: Boolean(product.is_boosted),
    is_featured: Boolean(product.is_featured),
    is_promoted_rank: product.is_featured ? 2 : product.is_boosted ? 1 : 0,
    status: product.status || 'Active',
    views_count: Number(product.views_count || 0),
    likes_count: Number(product.likes_count || 0),
    created_at: product.created_at || new Date().toISOString(),
    created_ts: Number.isFinite(createdTs) ? createdTs : Date.now(),
  };
}

export async function searchProductsWithEngine({
  query = '',
  campus = '',
  categories = [],
  conditions = [],
  minPrice = null,
  maxPrice = null,
  sort = 'newest',
  offset = 0,
  limit = 12,
  timeoutMs = ENGINE_TIMEOUT_MS,
} = {}) {
  const cfg = getSearchConfig();
  if (!cfg.configured || Date.now() < circuitOpenUntil) {
    return null;
  }

  const safeLimit = Math.max(1, Math.min(50, Number(limit) || 12));
  const safeOffset = Math.max(0, Math.min(1000, Number(offset) || 0));

  try {
    if (cfg.provider === 'meilisearch') {
      const sortRules =
        sort === 'price-low'
          ? ['price:asc', 'created_ts:desc']
          : sort === 'price-high'
            ? ['price:desc', 'created_ts:desc']
            : sort === 'oldest'
              ? ['created_ts:asc']
              : ['is_promoted_rank:desc', 'created_ts:desc'];

      const res = await fetch(`${cfg.host}/indexes/${encodeURIComponent(cfg.indexName)}/search`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          q: String(query || '').slice(0, 160),
          filter: buildFilterExpression({ campus, categories, conditions, minPrice, maxPrice }),
          sort: sortRules,
          offset: safeOffset,
          limit: safeLimit + 1,
          facets: ['campus', 'category', 'condition'],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        recordFailure();
        return null;
      }

      const data = await res.json();
      recordSuccess();
      const hits = Array.isArray(data?.hits) ? data.hits : [];
      const hasMore = hits.length > safeLimit;
      return {
        hits: hasMore ? hits.slice(0, safeLimit) : hits,
        hasMore,
        facets: data?.facetDistribution || null,
        engine: 'meilisearch',
      };
    }

    // Typesense REST Search API
    const filterParts = ['status:=Active'];
    if (campus) filterParts.push(`campus_normalized:=${sanitizeFilterString(campus).toLowerCase()}`);
    if (categories.length > 0) filterParts.push(`category:=[${categories.map(sanitizeFilterString).join(',')}]`);
    if (conditions.length > 0) filterParts.push(`condition:=[${conditions.map(sanitizeFilterString).join(',')}]`);
    if (minPrice !== null && minPrice !== undefined) filterParts.push(`price:>=${Number(minPrice)}`);
    if (maxPrice !== null && maxPrice !== undefined) filterParts.push(`price:<=${Number(maxPrice)}`);

    const sortBy =
      sort === 'price-low'
        ? 'price:asc,created_ts:desc'
        : sort === 'price-high'
          ? 'price:desc,created_ts:desc'
          : sort === 'oldest'
            ? 'created_ts:asc'
            : '_text_match:desc,is_promoted_rank:desc,created_ts:desc';

    const url = new URL(`${cfg.host}/collections/${encodeURIComponent(cfg.indexName)}/documents/search`);
    url.searchParams.set('q', query ? String(query).slice(0, 160) : '*');
    url.searchParams.set('query_by', 'title,category,campus,description');
    url.searchParams.set('filter_by', filterParts.join(' && '));
    url.searchParams.set('sort_by', sortBy);
    url.searchParams.set('per_page', String(safeLimit + 1));
    url.searchParams.set('page', String(Math.floor(safeOffset / safeLimit) + 1));
    url.searchParams.set('facet_by', 'campus,category,condition');

    const res = await fetch(url.toString(), {
      headers: { 'X-TYPESENSE-API-KEY': cfg.apiKey },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      recordFailure();
      return null;
    }

    const data = await res.json();
    recordSuccess();
    const hits = Array.isArray(data?.hits) ? data.hits.map((h) => h.document).filter(Boolean) : [];
    const hasMore = hits.length > safeLimit;
    return {
      hits: hasMore ? hits.slice(0, safeLimit) : hits,
      hasMore,
      facets: data?.facet_counts || null,
      engine: 'typesense',
    };
  } catch {
    recordFailure();
    return null;
  }
}

export async function upsertProductsToSearchIndex(products = []) {
  const cfg = getSearchConfig();
  if (!cfg.configured) return { skipped: true, count: 0 };

  const docs = products.map(mapProductToSearchDoc).filter(Boolean);
  if (docs.length === 0) return { skipped: false, count: 0 };

  if (cfg.provider === 'meilisearch') {
    const res = await fetch(`${cfg.host}/indexes/${encodeURIComponent(cfg.indexName)}/documents`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify(docs),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      throw new Error(`Meilisearch upsert failed (${res.status})`);
    }
    return { skipped: false, count: docs.length, engine: 'meilisearch' };
  }

  const ndjson = docs.map((d) => JSON.stringify(d)).join('\n');
  const res = await fetch(
    `${cfg.host}/collections/${encodeURIComponent(cfg.indexName)}/documents/import?action=upsert`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain',
        'X-TYPESENSE-API-KEY': cfg.apiKey,
      },
      body: ndjson,
      signal: AbortSignal.timeout(5000),
    }
  );
  if (!res.ok) {
    throw new Error(`Typesense upsert failed (${res.status})`);
  }
  return { skipped: false, count: docs.length, engine: 'typesense' };
}

export async function deleteProductsFromSearchIndex(productIds = []) {
  const cfg = getSearchConfig();
  const ids = (Array.isArray(productIds) ? productIds : [productIds]).filter(Boolean);
  if (!cfg.configured || ids.length === 0) return { skipped: true, count: 0 };

  if (cfg.provider === 'meilisearch') {
    const res = await fetch(`${cfg.host}/indexes/${encodeURIComponent(cfg.indexName)}/documents/delete-batch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify(ids),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      throw new Error(`Meilisearch delete failed (${res.status})`);
    }
    return { skipped: false, count: ids.length, engine: 'meilisearch' };
  }

  await Promise.all(
    ids.map((id) =>
      fetch(`${cfg.host}/collections/${encodeURIComponent(cfg.indexName)}/documents/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { 'X-TYPESENSE-API-KEY': cfg.apiKey },
        signal: AbortSignal.timeout(5000),
      })
    )
  );
  return { skipped: false, count: ids.length, engine: 'typesense' };
}

export async function ensureSearchIndexSettings() {
  const cfg = getSearchConfig();
  if (!cfg.configured) return { skipped: true };

  if (cfg.provider === 'meilisearch') {
    const res = await fetch(`${cfg.host}/indexes/${encodeURIComponent(cfg.indexName)}/settings`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        searchableAttributes: ['title', 'category', 'campus', 'description'],
        filterableAttributes: ['status', 'campus_normalized', 'campus', 'category', 'condition', 'price', 'is_boosted', 'is_featured'],
        sortableAttributes: ['created_ts', 'price', 'is_promoted_rank', 'views_count'],
        rankingRules: ['words', 'typo', 'proximity', 'attribute', 'sort', 'exactness'],
        typoTolerance: { enabled: true },
      }),
      signal: AbortSignal.timeout(5000),
    });
    return { ok: res.ok, engine: 'meilisearch' };
  }

  return { ok: true, engine: 'typesense' };
}

export function _resetSearchCircuitBreakerForTests() {
  consecutiveFailures = 0;
  circuitOpenUntil = 0;
}
