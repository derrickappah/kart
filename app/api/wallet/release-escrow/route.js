import { NextResponse } from 'next/server';
import { requireAdmin } from '@/utils/supabase/server';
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

    const { orderId } = body || {};
    if (!orderId || !isValidUuid(orderId)) {
      return NextResponse.json({ error: 'Valid Order ID is required' }, { status: 400 });
    }

    const { adminSupabase } = auth;
    const { data: order, error: orderError } = await adminSupabase
      .from('orders')
      .select('id, buyer_id, seller_id, status, escrow_status')
      .eq('id', orderId)
      .maybeSingle();

    if (orderError || !order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    if (order.escrow_status !== 'Held') {
      return NextResponse.json(
        { error: `Order escrow status is ${order.escrow_status}, not Held` },
        { status: 400 }
      );
    }

    if (!['Paid', 'Shipped', 'Delivered'].includes(order.status)) {
      return NextResponse.json(
        { error: 'Order status must be Paid, Shipped, or Delivered to release escrow' },
        { status: 400 }
      );
    }

    const { data: rpcResult, error: rpcError } = await adminSupabase.rpc('execute_escrow_release', {
      p_order_id: orderId,
      p_buyer_id: order.buyer_id,
    });

    if (rpcError || !rpcResult?.success) {
      return NextResponse.json(
        { error: rpcError?.message || 'Failed to release escrow' },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Escrow released successfully',
    });
  } catch (error) {
    console.error('Release escrow error:', error);
    return NextResponse.json({ error: error.message || 'Failed to release escrow' }, { status: 500 });
  }
}
