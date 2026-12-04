import { NextResponse } from 'next/server';
import { createServiceRoleClient } from '@/utils/supabase/server';
import { verifyInternalWorkerRequest } from '@/lib/internalAuth';

async function handlePurge(request) {
  const auth = verifyInternalWorkerRequest(request);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const adminSupabase = createServiceRoleClient();
    const { searchParams } = new URL(request.url);
    const batchLimit = Math.max(
      100,
      Math.min(50000, parseInt(searchParams.get('limit') || '5000', 10) || 5000)
    );

    const { data, error } = await adminSupabase.rpc('purge_expired_read_notifications', {
      p_batch_limit: batchLimit,
    });

    if (error) {
      // Fallback if the RPC has not been migrated yet: delete directly using read_at
      const cutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { error: deleteError, count } = await adminSupabase
        .from('notifications')
        .delete({ count: 'exact' })
        .eq('is_read', true)
        .lte('read_at', cutoffIso);

      if (deleteError) {
        throw new Error(deleteError.message);
      }

      return NextResponse.json(
        { ok: true, deleted: count || 0, mode: 'direct' },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json(
      { ok: true, deleted: Number(data) || 0, mode: 'rpc' },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[Cron purge-read-notifications] Error:', err?.message || err);
    return NextResponse.json(
      { ok: false, error: 'Failed to purge read notifications' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

export async function GET(request) {
  return handlePurge(request);
}

export async function POST(request) {
  return handlePurge(request);
}
