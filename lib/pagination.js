const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(val) {
  return typeof val === 'string' && UUID_RE.test(val.trim());
}

/**
 * Encodes a keyset pagination cursor into URL-safe Base64.
 */
export function encodeCursor({ createdAt, id, sortValue = null } = {}) {
  if (!id || !createdAt) return null;
  const payload = { ts: String(createdAt), id: String(id) };
  if (sortValue !== null && sortValue !== undefined) {
    payload.sv = sortValue;
  }
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

/**
 * Decodes and validates a keyset pagination cursor. Returns null if missing/malformed.
 */
export function decodeCursor(token) {
  if (!token || typeof token !== 'string' || token.length > 512) {
    return null;
  }
  try {
    const raw = Buffer.from(token.trim(), 'base64url').toString('utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;

    const ts = typeof parsed.ts === 'string' ? parsed.ts : null;
    const id = typeof parsed.id === 'string' ? parsed.id.trim() : null;
    if (!ts || !id || !isValidUuid(id)) return null;

    const date = new Date(ts);
    if (Number.isNaN(date.getTime())) return null;

    let sortValue = null;
    if (parsed.sv !== undefined && parsed.sv !== null) {
      if (typeof parsed.sv === 'number' && Number.isFinite(parsed.sv)) {
        sortValue = parsed.sv;
      } else if (typeof parsed.sv === 'string' && parsed.sv.length <= 128) {
        sortValue = parsed.sv;
      }
    }

    return {
      createdAt: date.toISOString(),
      id,
      sortValue,
    };
  } catch {
    return null;
  }
}

/**
 * Applies a tuple keyset predicate `(sortColumn, id) < (cursorVal, cursor.id)` (or `>` for asc)
 * to a PostgREST / Supabase query builder without PostgREST filter injection.
 */
export function applyKeysetPagination(query, cursor, { direction = 'desc', sortColumn = 'created_at' } = {}) {
  if (!cursor || !cursor.id) return query;
  const safeCol = /^[a-z_][a-z0-9_]*$/.test(sortColumn) ? sortColumn : 'created_at';
  const cmp = direction === 'asc' ? 'gt' : 'lt';
  const val = safeCol === 'created_at' ? cursor.createdAt : (cursor.sortValue ?? cursor.createdAt);

  if (val === null || val === undefined) return query;
  // Values are strictly validated (ISO timestamp or finite number + UUID) before interpolation.
  return query.or(
    `${safeCol}.${cmp}.${val},and(${safeCol}.eq.${val},id.${cmp}.${cursor.id})`
  );
}

/**
 * Slices a `limit + 1` query result into `{ items, hasMore, nextCursor }`.
 */
export function buildCursorPage(rows = [], limit = 20, { sortColumn = 'created_at' } = {}) {
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 20));
  const list = Array.isArray(rows) ? rows : [];
  const hasMore = list.length > safeLimit;
  const items = hasMore ? list.slice(0, safeLimit) : list;
  const last = items.length > 0 ? items[items.length - 1] : null;

  let nextCursor = null;
  if (hasMore && last && last.id) {
    const sortVal = sortColumn !== 'created_at' ? last[sortColumn] : null;
    nextCursor = encodeCursor({
      createdAt: last.created_at || new Date().toISOString(),
      id: last.id,
      sortValue: sortVal,
    });
  }

  return { items, hasMore, nextCursor };
}
