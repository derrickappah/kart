import { NextResponse } from 'next/server';
import { createServiceRoleClient } from '@/utils/supabase/server';
import { flushCountersToPostgres } from '@/lib/counters';
import { verifyInternalWorkerRequest } from '@/lib/internalAuth';

async function handleFlush(request) {
  const auth = verifyInternalWorkerRequest(request);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const adminSupabase = createServiceRoleClient();
    const summary = await flushCountersToPostgres(adminSupabase);
    return NextResponse.json({ ok: true, ...summary }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[Worker flush-counters] Error:', err?.message || err);
    return NextResponse.json({ ok: false, error: 'Flush failed' }, { status: 500 });
  }
}

export async function GET(request) {
  return handleFlush(request);
}

export async function POST(request) {
  return handleFlush(request);
}
