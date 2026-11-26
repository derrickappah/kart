import { NextResponse } from 'next/server';
import { createServiceRoleClient } from '@/utils/supabase/server';
import { runDailyReconciliation } from '@/lib/reconciliation';
import { verifyInternalWorkerRequest } from '@/lib/internalAuth';

async function handleReconcile(request) {
  const auth = verifyInternalWorkerRequest(request);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const adminSupabase = createServiceRoleClient();
    const { searchParams } = new URL(request.url);
    const windowHours = Math.max(1, Math.min(168, parseInt(searchParams.get('hours') || '24', 10) || 24));
    const report = await runDailyReconciliation(adminSupabase, { windowHours });
    return NextResponse.json({ ok: true, ...report }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[Cron reconcile-paystack] Error:', err?.message || err);
    return NextResponse.json({ ok: false, error: 'Reconciliation failed' }, { status: 500 });
  }
}

export async function GET(request) {
  return handleReconcile(request);
}

export async function POST(request) {
  return handleReconcile(request);
}
