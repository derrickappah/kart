import { NextResponse } from 'next/server'
import { createClient, createServiceRoleClient } from '@/utils/supabase/server'
import { verifyTransaction } from '@/lib/paystack'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request) {
    try {
        const supabase = await createClient(request)
        const { data: { user } } = await supabase.auth.getUser()

        if (!user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }

        let body
        try {
            body = await request.json()
        } catch {
            return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
        }

        const orderId = typeof body?.orderId === 'string' ? body.orderId.trim() : ''
        if (!orderId || !UUID_RE.test(orderId)) {
            return NextResponse.json({ error: 'Valid orderId is required.' }, { status: 400 })
        }

        const adminSupabase = createServiceRoleClient()

        // 1. Fetch order
        const { data: order, error: orderError } = await adminSupabase
            .from('orders')
            .select('id, buyer_id, seller_id, product_id, quantity, status, payment_reference, paystack_transaction_id')
            .eq('id', orderId)
            .maybeSingle()

        if (orderError) {
            console.error('[Order Cancel] DB lookup failed:', orderError)
            return NextResponse.json({ error: 'Failed to load order.' }, { status: 500 })
        }

        if (!order) {
            return NextResponse.json({ error: 'Order not found.' }, { status: 404 })
        }

        // 2. Verify authenticated user is the buyer
        if (order.buyer_id !== user.id) {
            return NextResponse.json(
                { error: 'Only the buyer can cancel this order.' },
                { status: 403 }
            )
        }

        // 3. Only allow cancellation when order.status === 'Pending' (unpaid)
        if (order.status !== 'Pending' || order.paystack_transaction_id) {
            return NextResponse.json(
                { error: 'Only pending unpaid orders can be cancelled.' },
                { status: 400 }
            )
        }

        // 4. If a Paystack payment_reference exists, verify it has NOT already been paid
        if (order.payment_reference && process.env.PAYSTACK_SECRET_KEY) {
            try {
                const verification = await verifyTransaction(order.payment_reference)
                if (verification?.data?.status === 'success') {
                    return NextResponse.json(
                        { error: 'Only pending unpaid orders can be cancelled.' },
                        { status: 400 }
                    )
                }
            } catch (verifyErr) {
                const errMsg = (verifyErr?.message || '').toLowerCase()
                const isUnpaidOrMissingRef =
                    errMsg.includes('not found') ||
                    errMsg.includes('invalid') ||
                    errMsg.includes('no transaction')
                if (!isUnpaidOrMissingRef) {
                    console.error('[Order Cancel] Paystack verification error:', verifyErr)
                    return NextResponse.json(
                        { error: 'Unable to verify payment status right now. Please try again.' },
                        { status: 503 }
                    )
                }
            }
        }

        // 5. Atomically transition Pending -> Cancelled
        // Note: products.stock_quantity is only decremented upon payment confirmation (Paid),
        // not during Pending order creation (/api/orders/create), so no stock restoration is required.
        const { data: updatedOrder, error: updateError } = await adminSupabase
            .from('orders')
            .update({
                status: 'Cancelled',
                updated_at: new Date().toISOString(),
            })
            .eq('id', order.id)
            .eq('status', 'Pending')
            .select('id, status')
            .maybeSingle()

        if (updateError) {
            console.error('[Order Cancel] Failed to cancel order:', updateError)
            return NextResponse.json({ error: 'Failed to cancel order.' }, { status: 500 })
        }

        if (!updatedOrder) {
            // Order status changed concurrently (e.g., webhook just marked it Paid or already Cancelled)
            return NextResponse.json(
                { error: 'Only pending unpaid orders can be cancelled.' },
                { status: 400 }
            )
        }

        // 6. Record order status history
        const { error: historyError } = await adminSupabase
            .from('order_status_history')
            .insert({
                order_id: order.id,
                old_status: 'Pending',
                new_status: 'Cancelled',
                changed_by: user.id,
                notes: 'Pending unpaid order cancelled by buyer',
            })

        if (historyError) {
            console.error('[Order Cancel] Failed to record status history:', historyError)
        }

        return NextResponse.json(
            {
                ok: true,
                order: {
                    id: updatedOrder.id,
                    status: 'Cancelled',
                },
            },
            { status: 200 }
        )
    } catch (error) {
        console.error('[Order Cancel] Unexpected error:', error)
        return NextResponse.json(
            { error: 'Internal server error.' },
            { status: 500 }
        )
    }
}
