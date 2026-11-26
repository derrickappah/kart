import { NextResponse } from 'next/server';
import { requireAdmin } from '@/utils/supabase/server';
import { withIdempotency } from '@/lib/idempotency';
import { isValidUuid } from '@/lib/pagination';

export async function POST(request) {
  try {
    const auth = await requireAdmin(request);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { withdrawalRequestId, reason } = body || {};
    if (!withdrawalRequestId || !isValidUuid(withdrawalRequestId)) {
      return NextResponse.json({ error: 'Valid withdrawalRequestId is required' }, { status: 400 });
    }

    const { adminSupabase, user } = auth;
    const safeReason = typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 500) : 'No reason provided';

    return withIdempotency({
      request,
      adminSupabase,
      scope: 'admin:withdrawal:reject',
      userId: user.id,
      payload: { withdrawalRequestId, reason: safeReason },
      handler: async () => {
        const { data: finalized, error } = await adminSupabase.rpc('finalize_withdrawal_payout', {
          p_request_id: withdrawalRequestId,
          p_outcome: 'rejected',
          p_admin_id: user.id,
          p_notes: safeReason,
          p_manual_meta: {},
        });

        if (error) {
          return NextResponse.json({ error: error.message || 'Failed to reject withdrawal request' }, { status: 400 });
        }

        return NextResponse.json({
          success: true,
          withdrawal_request: finalized,
        });
      },
    });
  } catch (error) {
    console.error('Reject withdrawal error:', error);
    return NextResponse.json({ error: error.message || 'Failed to reject withdrawal' }, { status: 500 });
  }
}
