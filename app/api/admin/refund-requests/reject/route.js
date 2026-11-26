import { NextResponse } from 'next/server';
import { requireAdmin } from '@/utils/supabase/server';
import { isValidUuid } from '@/lib/pagination';

export async function POST(request) {
    try {
        const admin = await requireAdmin(request);
        if (!admin.ok) {
            return NextResponse.json({ error: admin.error }, { status: admin.status });
        }
        const { user, adminSupabase } = admin;

        const body = await request.json().catch(() => ({}));
        const { requestId } = body;
        const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 500) : '';

        if (!isValidUuid(requestId)) {
            return NextResponse.json({ error: 'Valid Request ID is required' }, { status: 400 });
        }

        // 1. Get refund request or fallback to order by ID
        let refundRequest = null;
        let hasRefundRequestRow = false;
        try {
            const { data: fetchedRequest } = await adminSupabase
                .from('refund_requests')
                .select('id, order_id, buyer_id, status')
                .eq('id', requestId)
                .maybeSingle();

            if (fetchedRequest) {
                refundRequest = fetchedRequest;
                hasRefundRequestRow = true;
            }
        } catch (e) {
            console.warn('Notice: refund_requests fetch skipped:', e?.message || e);
        }

        if (!refundRequest) {
            const { data: order } = await adminSupabase
                .from('orders')
                .select('id, buyer_id, refund_status')
                .eq('id', requestId)
                .maybeSingle();

            if (order) {
                refundRequest = {
                    id: order.id,
                    order_id: order.id,
                    buyer_id: order.buyer_id,
                    status: order.refund_status === 'Requested' ? 'Pending' : order.refund_status
                };
            }
        }

        if (!refundRequest) {
            return NextResponse.json({ error: 'Refund request or associated order not found' }, { status: 404 });
        }

        if (refundRequest.status !== 'Pending') {
            return NextResponse.json({ error: 'Request is already resolved' }, { status: 400 });
        }

        // 2. Atomically claim Pending refund_requests row if present
        if (hasRefundRequestRow) {
            const { data: updatedReq, error: reqUpdateErr } = await adminSupabase
                .from('refund_requests')
                .update({
                    status: 'Rejected',
                    admin_notes: reason || 'Refund request rejected by admin.',
                    updated_at: new Date().toISOString()
                })
                .eq('id', requestId)
                .eq('status', 'Pending')
                .select('id')
                .maybeSingle();

            if (reqUpdateErr) {
                console.error('Error rejecting refund_request:', reqUpdateErr);
                return NextResponse.json({ error: 'Failed to reject refund request' }, { status: 500 });
            }
            if (!updatedReq) {
                return NextResponse.json({ error: 'Request is already resolved' }, { status: 409 });
            }
        }

        // 3. Update order refund_status atomically
        const { data: updatedOrder } = await adminSupabase
            .from('orders')
            .update({ refund_status: 'Rejected' })
            .eq('id', refundRequest.order_id)
            .in('refund_status', ['Requested', 'Pending'])
            .select('id')
            .maybeSingle();

        if (!hasRefundRequestRow && !updatedOrder) {
            return NextResponse.json({ error: 'Request is already resolved' }, { status: 409 });
        }

        // 4. Record history
        await adminSupabase.from('order_status_history').insert({
            order_id: refundRequest.order_id,
            old_status: 'Paid',
            new_status: 'Paid',
            changed_by: user.id,
            notes: `Refund request rejected by admin. Reason: ${reason || 'N/A'}`,
        });

        // 5. Notify buyer
        await adminSupabase.from('notifications').insert({
            user_id: refundRequest.buyer_id,
            type: 'RefundRejected',
            title: 'Refund Request Rejected',
            message: `Your refund request for order #${refundRequest.order_id.slice(0, 8)} was rejected. Reason: ${reason || 'N/A'}`,
            related_order_id: refundRequest.order_id,
        });

        return NextResponse.json({
            success: true,
            message: 'Refund request rejected successfully',
        });

    } catch (error) {
        console.error('Reject refund error:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
