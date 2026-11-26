import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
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

    const { orderId, reason, description } = body || {};
    if (!orderId || !isValidUuid(orderId)) {
      return NextResponse.json({ error: 'Valid Order ID is required' }, { status: 400 });
    }

    const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
    const trimmedDescription = typeof description === 'string' ? description.trim() : '';

    if (!trimmedReason || trimmedReason.length > 200) {
      return NextResponse.json({ error: 'Dispute reason is required (max 200 chars)' }, { status: 400 });
    }
    if (!trimmedDescription) {
      return NextResponse.json({ error: 'Please describe the issue in detail' }, { status: 400 });
    }
    if (trimmedDescription.length > 1000) {
      return NextResponse.json({ error: 'Description must not exceed 1000 characters' }, { status: 400 });
    }

    const adminSupabase = createServiceRoleClient();
    const { data: order, error: orderError } = await adminSupabase
      .from('orders')
      .select('id, buyer_id, status, escrow_status')
      .eq('id', orderId)
      .maybeSingle();

    if (orderError || !order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    if (order.buyer_id !== userId) {
      return NextResponse.json({ error: 'Unauthorized. Only the buyer can request a refund.' }, { status: 403 });
    }

    const allowedStatuses = ['Paid', 'Shipped', 'Delivered'];
    if (!allowedStatuses.includes(order.status)) {
      return NextResponse.json(
        {
          error: `Refunds can only be requested for orders with status: ${allowedStatuses.join(', ')}. Current status: ${order.status}`,
        },
        { status: 400 }
      );
    }
    if (order.escrow_status !== 'Held') {
      return NextResponse.json({ error: `Order escrow is already ${order.escrow_status}.` }, { status: 400 });
    }

    const { data: insertedRequest, error: refundError } = await adminSupabase
      .from('refund_requests')
      .insert({
        order_id: orderId,
        buyer_id: userId,
        reason: trimmedReason,
        description: trimmedDescription,
        status: 'Pending',
      })
      .select()
      .single();

    if (refundError) {
      if (refundError.code === '23505') {
        return NextResponse.json(
          { error: 'A pending refund request already exists for this order.' },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: 'Failed to submit refund request' }, { status: 500 });
    }

    await adminSupabase
      .from('orders')
      .update({ refund_status: 'Requested', updated_at: new Date().toISOString() })
      .eq('id', orderId);

    await adminSupabase.from('order_status_history').insert({
      order_id: orderId,
      old_status: order.status,
      new_status: order.status,
      changed_by: userId,
      notes: `Buyer requested a refund. Reason: ${trimmedReason}. Details: ${trimmedDescription}`,
    });

    return NextResponse.json({
      success: true,
      message: 'Refund request submitted successfully. An admin will review it shortly.',
      data: insertedRequest,
    });
  } catch (error) {
    console.error('Request refund error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
