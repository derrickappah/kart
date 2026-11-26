import redis from './redis.js';

/**
 * Enqueues a durable domain event into `public.outbox_events` and optionally nudges
 * Upstash QStash so serverless workers wake up immediately.
 */
export async function enqueueOutboxEvent(adminSupabase, {
  aggregateType,
  aggregateId,
  eventType,
  dedupeKey = null,
  payload = {},
  maxAttempts = 6,
}) {
  if (!adminSupabase) {
    throw new Error('adminSupabase client is required to enqueue outbox events');
  }

  const row = {
    aggregate_type: String(aggregateType || 'domain'),
    aggregate_id: String(aggregateId || '0'),
    event_type: String(eventType),
    dedupe_key: dedupeKey || `${eventType}:${aggregateId}:${Date.now()}`,
    payload,
    status: 'pending',
    max_attempts: maxAttempts,
    available_at: new Date().toISOString(),
  };

  const { data, error } = await adminSupabase
    .from('outbox_events')
    .upsert(row, { onConflict: 'dedupe_key', ignoreDuplicates: true })
    .select('id, event_type, dedupe_key')
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to enqueue outbox event (${eventType}): ${error.message}`);
  }

  void nudgeQStashOutboxWorker().catch(() => {});
  return data;
}

/**
 * Optionally wakes up the serverless outbox consumer via Upstash QStash when configured.
 */
export async function nudgeQStashOutboxWorker() {
  const token = process.env.QSTASH_TOKEN;
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
  if (!token || !appUrl) return { skipped: true };

  const target = `${appUrl}/api/internal/workers/outbox`;
  const qstashUrl = (process.env.QSTASH_URL || 'https://qstash.upstash.io').replace(/\/+$/, '');
  const res = await fetch(`${qstashUrl}/v2/publish/${encodeURIComponent(target)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Upstash-Retries': '3',
    },
    body: JSON.stringify({ trigger: 'outbox_enqueue' }),
    signal: AbortSignal.timeout(2500),
  });
  return { skipped: false, ok: res.ok };
}

/**
 * Publishes a real-time WebSocket event via Redis Pub/Sub so stateless chat-ws pods
 * can fan out to connected users without Supabase Realtime.
 */
export async function publishWsEvent(channel, event, data) {
  if (!redis || !channel || !event) return false;
  try {
    const message = JSON.stringify({ channel, event, data, ts: Date.now() });
    await redis.publish(channel, message);
    return true;
  } catch {
    return false;
  }
}
