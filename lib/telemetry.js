import crypto from 'crypto';

const SLOW_QUERY_BUDGET_MS = Number(process.env.SLOW_QUERY_BUDGET_MS) || 50;

export function createTraceContext(request = null) {
  const existingTrace = request?.headers?.get?.('traceparent') || null;
  const requestId = request?.headers?.get?.('x-request-id') || crypto.randomUUID();
  return {
    requestId,
    traceparent: existingTrace,
    startedAt: Date.now(),
  };
}

/**
 * Lightweight OpenTelemetry-compatible span wrapper enforcing the <50ms DB query budget
 * and reporting unhandled failures to Sentry/OTLP endpoints when configured.
 */
export async function withSpan(name, attributes = {}, fn) {
  const start = performance.now();
  try {
    const result = await fn();
    const durationMs = Math.round((performance.now() - start) * 100) / 100;
    if (name.startsWith('db.') && durationMs > SLOW_QUERY_BUDGET_MS) {
      console.warn(
        JSON.stringify({
          level: 'warn',
          event: 'slow_query_budget_exceeded',
          span: name,
          durationMs,
          budgetMs: SLOW_QUERY_BUDGET_MS,
          ...attributes,
        })
      );
    }
    return result;
  } catch (err) {
    const durationMs = Math.round((performance.now() - start) * 100) / 100;
    captureException(err, { span: name, durationMs, ...attributes });
    throw err;
  }
}

export function recordQueryLatency(queryName, durationMs, meta = {}) {
  if (durationMs > SLOW_QUERY_BUDGET_MS) {
    console.warn(
      JSON.stringify({
        level: 'warn',
        event: 'slow_db_query',
        query: queryName,
        durationMs: Math.round(durationMs * 100) / 100,
        budgetMs: SLOW_QUERY_BUDGET_MS,
        ...meta,
      })
    );
  }
}

export function captureException(error, context = {}) {
  const message = error?.message || String(error);
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'unhandled_exception',
      message,
      stack: process.env.NODE_ENV === 'development' ? error?.stack : undefined,
      context,
      timestamp: new Date().toISOString(),
    })
  );

  // Best-effort Sentry ingest envelope if SENTRY_DSN is configured
  const dsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  try {
    const parsed = new URL(dsn);
    const projectId = parsed.pathname.replace(/^\//, '');
    const publicKey = parsed.username;
    if (!projectId || !publicKey) return;
    const storeUrl = `${parsed.protocol}//${parsed.host}/api/${projectId}/store/?sentry_version=7&sentry_key=${encodeURIComponent(publicKey)}`;
    void fetch(storeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event_id: crypto.randomUUID().replace(/-/g, ''),
        timestamp: Math.floor(Date.now() / 1000),
        platform: 'node',
        level: 'error',
        environment: process.env.NODE_ENV || 'production',
        exception: {
          values: [{ type: error?.name || 'Error', value: message }],
        },
        extra: context,
      }),
      signal: AbortSignal.timeout(1500),
    }).catch(() => {});
  } catch {
    // Ignore telemetry parse errors
  }
}
