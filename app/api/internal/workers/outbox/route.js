import { NextResponse } from 'next/server';
import { createServiceRoleClient } from '@/utils/supabase/server';
import { processOutboxBatch } from '@/lib/workers/outboxProcessor';
import { verifyInternalWorkerRequest } from '@/lib/internalAuth';

async function handleOutbox(request) {
  const auth = verifyInternalWorkerRequest(request);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const adminSupabase = createServiceRoleClient();
    const result = await processOutboxBatch({
      adminSupabase,
      workerId: `vercel-cron-${Date.now()}`,
      batchSize: 100,
    });
    return NextResponse.json({ ok: true, ...result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[Worker outbox] Error:', err?.message || err);
    return NextResponse.json({ ok: false, error: 'Outbox processing failed' }, { status: 500 });
  }
}

export async function GET(request) {
  return handleOutbox(request);
}

export async function POST(request) {
  return handleOutbox(request);
}
