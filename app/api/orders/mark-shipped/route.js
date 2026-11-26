import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { createNotification } from '@/lib/notifications';
import { isValidUuid } from '@/lib/pagination';

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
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

    const adminSupabase = createServiceRoleClient();
    const { data: order, error: orderError } = await adminSupabase
      .from('orders')
      .select('id, buyer_id, seller_id, status')
      .eq('id', orderId)
      .maybeSingle();

    if (orderError || !order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    if (order.seller_id !== userId) {
      return NextResponse.json({ error: 'Only the seller can mark the item as shipped' }, { status: 403 });
    }

    if (order.status?.toLowerCase() !== 'paid') {
      return NextResponse.json(
        { error: `Order status must be Paid to mark as shipped. Current status: ${order.status}` },
        { status: 400 }
      );
    }

    const { data: updated, error: updateError } = await adminSupabase
      .from('orders')
      .update({
        status: 'Shipped',
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId)
      .eq('seller_id', userId)
      .in('status', ['Paid', 'paid'])
      .select('id')
      .maybeSingle();

    if (updateError) {
      return NextResponse.json({ error: 'Failed to update order status' }, { status: 500 });
    }
    if (!updated) {
      return NextResponse.json({ error: 'Order was already updated' }, { status: 409 });
    }

    await adminSupabase.from('order_status_history').insert({
      order_id: orderId,
      old_status: order.status,
      new_status: 'Shipped',
      changed_by: userId,
      notes: 'Order marked as shipped by seller',
    });

    await createNotification(adminSupabase, {
      userId: order.buyer_id,
      type: 'ItemShipped',
      title: 'Order Shipped',
      message: `The seller has marked your order #${orderId.slice(0, 8)} as shipped.`,
      relatedOrderId: orderId,
    });

    return NextResponse.json({
      success: true,
      message: 'Order marked as shipped successfully',
    });
  } catch (error) {
    console.error('Mark as shipped error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
