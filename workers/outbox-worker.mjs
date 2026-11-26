import { createClient } from '@supabase/supabase-js';
import { processOutboxBatch } from '../lib/workers/outboxProcessor.js';
import { flushCountersToPostgres } from '../lib/counters.js';
import { rebuildFeedZSets } from '../lib/feedEngine.js';

const WORKER_ID = process.env.WORKER_ID || `outbox-${process.env.HOSTNAME || 'local'}-${process.pid}`;
const BATCH_SIZE = Number(process.env.OUTBOX_BATCH_SIZE || 100);
const FLUSH_INTERVAL_MS = Number(process.env.COUNTER_FLUSH_INTERVAL_MS || 30000);
const FEED_REFRESH_INTERVAL_MS = Number(process.env.FEED_REFRESH_INTERVAL_MS || 90000);

function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured');
  }
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

let running = true;
let activeTasks = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runOutboxLoop(adminSupabase) {
  console.log(JSON.stringify({ worker: WORKER_ID, status: 'started', batchSize: BATCH_SIZE }));

  while (running) {
    activeTasks += 1;
    let delayMs = 3000;
    try {
      const res = await processOutboxBatch({
        adminSupabase,
        workerId: WORKER_ID,
        batchSize: BATCH_SIZE,
      });

      if (res.claimed > 0) {
        console.log(JSON.stringify({ worker: WORKER_ID, loop: 'outbox', ...res }));
        delayMs = res.claimed >= Math.floor(BATCH_SIZE * 0.5) ? 250 : 1000;
      }
    } catch (err) {
      console.error(JSON.stringify({ worker: WORKER_ID, loop: 'outbox', error: err?.message || String(err) }));
      delayMs = 5000;
    } finally {
      activeTasks -= 1;
    }

    if (running) {
      await sleep(delayMs);
    }
  }
}

async function main() {
  const adminSupabase = createAdminClient();

  const flushTimer = setInterval(async () => {
    if (!running) return;
    activeTasks += 1;
    try {
      const stats = await flushCountersToPostgres(adminSupabase);
      if (stats.productsFlushed > 0 || stats.adsFlushed > 0) {
        console.log(JSON.stringify({ worker: WORKER_ID, job: 'flushCounters', ...stats }));
      }
    } catch (err) {
      console.error(JSON.stringify({ worker: WORKER_ID, job: 'flushCounters', error: err?.message || String(err) }));
    } finally {
      activeTasks -= 1;
    }
  }, FLUSH_INTERVAL_MS);

  const feedTimer = setInterval(async () => {
    if (!running) return;
    activeTasks += 1;
    try {
      const stats = await rebuildFeedZSets(adminSupabase, { limitPerFeed: 500 });
      console.log(JSON.stringify({ worker: WORKER_ID, job: 'rebuildFeedZSets', ...stats }));
    } catch (err) {
      console.error(JSON.stringify({ worker: WORKER_ID, job: 'rebuildFeedZSets', error: err?.message || String(err) }));
    } finally {
      activeTasks -= 1;
    }
  }, FEED_REFRESH_INTERVAL_MS);

  const shutdown = async (signal) => {
    if (!running) return;
    running = false;
    clearInterval(flushTimer);
    clearInterval(feedTimer);
    console.log(JSON.stringify({ worker: WORKER_ID, status: 'draining', signal }));

    const deadline = Date.now() + 15000;
    while (activeTasks > 0 && Date.now() < deadline) {
      await sleep(100);
    }
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await runOutboxLoop(adminSupabase);
}

main().catch((err) => {
  console.error('[outbox-worker] Fatal error:', err);
  process.exit(1);
});
