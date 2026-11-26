-- ============================================================================
-- Kart 10M-User Slow Query & Latency Budget Verification (< 50ms p95 Target)
-- Run periodically or in CI/staging after load tests
-- ============================================================================

-- 1. Top 20 Queries Violating 50ms Mean Latency Budget
SELECT
    queryid,
    calls,
    round(mean_exec_time::numeric, 2) AS mean_ms,
    round(max_exec_time::numeric, 2) AS max_ms,
    round(total_exec_time::numeric, 2) AS total_ms,
    rows,
    left(regexp_replace(query, '\s+', ' ', 'g'), 140) AS query_sample
FROM pg_stat_statements
WHERE calls >= 20
  AND mean_exec_time > 50
ORDER BY mean_exec_time DESC
LIMIT 20;

-- 2. Sequential Scan Hotspots (indicates missing index or ILIKE '%...%' regression)
SELECT
    schemaname,
    relname AS table_name,
    seq_scan,
    seq_tup_read,
    idx_scan,
    n_live_tup
FROM pg_stat_user_tables
WHERE schemaname = 'public'
  AND n_live_tup > 10000
  AND seq_scan > idx_scan
ORDER BY seq_tup_read DESC
LIMIT 20;

-- 3. Cache Hit Ratio (Target >= 99.0%)
SELECT
    sum(heap_blks_hit) AS heap_hit,
    sum(heap_blks_read) AS heap_read,
    round(
        sum(heap_blks_hit) * 100.0 / NULLIF(sum(heap_blks_hit) + sum(heap_blks_read), 0),
        3
    ) AS buffer_cache_hit_pct
FROM pg_statio_user_tables;

-- 4. Outbox Backlog & Dead-Letter Health
SELECT
    status,
    COUNT(*) AS count,
    round(EXTRACT(EPOCH FROM (now() - MIN(created_at)))::numeric, 1) AS oldest_age_sec
FROM public.outbox_events
GROUP BY status
ORDER BY status;
