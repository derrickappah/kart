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

    const { orderId, reason } = body || {};
    if (!orderId || !isValidUuid(orderId)) {
      return NextResponse.json({ error: 'Valid Order ID is required' }, { status: 400 });
    }

    const { adminSupabase, user } = auth;
    const safeReason = typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 500) : 'Manual admin refund';

    return withIdempotency({
      request,
      adminSupabase,
      scope: 'admin:orders:refund',
      userId: user.id,
      payload: { orderId, reason: safeReason },
      handler: async () => {
        const { data: rpcRes, error: rpcErr } = await adminSupabase.rpc('execute_admin_order_refund', {
          p_order_id: orderId,
          p_admin_id: user.id,
          p_reason: safeReason,
        });

        if (rpcErr || !rpcRes?.success) {
          return NextResponse.json(
            { error: rpcErr?.message || 'Failed to refund order' },
            { status: 400 }
          );
        }

        return NextResponse.json({
          success: true,
          message: 'Order refunded successfully',
        });
      },
    });
  } catch (error) {
    console.error('Refund error:', error);
    return NextResponse.json({ error: error.message || 'Failed to process refund' }, { status: 500 });
  }
}
