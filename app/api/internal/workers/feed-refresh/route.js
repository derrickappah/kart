import { NextResponse } from 'next/server';
import { createServiceRoleReadClient } from '@/utils/supabase/server';
import { rebuildFeedZSets } from '@/lib/feedEngine';
import { verifyInternalWorkerRequest } from '@/lib/internalAuth';

async function handleRefresh(request) {
  const auth = verifyInternalWorkerRequest(request);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const readClient = createServiceRoleReadClient();
    const result = await rebuildFeedZSets(readClient, { limitPerFeed: 500 });
    return NextResponse.json({ ok: true, ...result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[Worker feed-refresh] Error:', err?.message || err);
    return NextResponse.json({ ok: false, error: 'Feed refresh failed' }, { status: 500 });
  }
}

export async function GET(request) {
  return handleRefresh(request);
}

export async function POST(request) {
  return handleRefresh(request);
}
