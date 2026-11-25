import crypto from 'crypto'
import { NextResponse } from 'next/server'
import { createClient, createServiceRoleClient } from '@/utils/supabase/server'
import {
    DELIVERY_QR_TTL_MS,
    createDeliveryQrToken,
    hasPendingOrApprovedRefund,
} from '@/lib/deliveryQr'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' }

/**
 * Seller-generated short-lived Delivery Handover QR code.
 * Flow: Seller displays this QR on a `Shipped` order -> Buyer scans it in-app ->
 * Buyer submits `{ orderId, qrToken, method: "qr" }` to `POST /api/orders/confirm-delivery`
 * to atomically confirm delivery & release escrow.
 */
export async function POST(request) {
    try {
        const supabase = await createClient(request)
        const { data: { user } } = await supabase.auth.getUser()

        if (!user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS })
        }

        let body
        try {
            body = await request.json()
        } catch {
            return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400, headers: NO_STORE_HEADERS })
        }

        const orderId = typeof body?.orderId === 'string' ? body.orderId.trim() : ''
        if (!orderId || !UUID_RE.test(orderId)) {
            return NextResponse.json({ error: 'Valid orderId is required.' }, { status: 400, headers: NO_STORE_HEADERS })
        }

        const adminSupabase = createServiceRoleClient()

        const { data: order, error: orderError } = await adminSupabase
            .from('orders')
            .select('*')
            .eq('id', orderId)
            .maybeSingle()

        if (orderError) {
            console.error('[Delivery QR] Failed to fetch order:', orderError)
            return NextResponse.json({ error: 'Failed to load order.' }, { status: 500, headers: NO_STORE_HEADERS })
        }

        if (!order) {
            return NextResponse.json({ error: 'Order not found.' }, { status: 404, headers: NO_STORE_HEADERS })
        }

        if (order.seller_id !== user.id) {
            return NextResponse.json(
                { error: 'Only the seller can generate a delivery handover QR code.' },
                { status: 403, headers: NO_STORE_HEADERS }
            )
        }

        if (order.status !== 'Shipped') {
            return NextResponse.json(
                { error: `Delivery QR can only be generated when the order is Shipped. Current status: ${order.status}` },
                { status: 400, headers: NO_STORE_HEADERS }
            )
        }

        if (order.escrow_status && order.escrow_status !== 'Held') {
            return NextResponse.json(
                { error: `Order escrow must be Held to generate a delivery QR. Current escrow status: ${order.escrow_status}` },
                { status: 400, headers: NO_STORE_HEADERS }
            )
        }

        const hasDispute = await hasPendingOrApprovedRefund(adminSupabase, order)
        if (hasDispute) {
            return NextResponse.json(
                { error: 'Cannot generate delivery QR while a refund dispute is pending or approved.' },
                { status: 400, headers: NO_STORE_HEADERS }
            )
        }

        const nonce = crypto.randomBytes(24).toString('base64url')
        const expiresAtMs = Date.now() + DELIVERY_QR_TTL_MS
        const expiresAtIso = new Date(expiresAtMs).toISOString()
        const exp = Math.floor(expiresAtMs / 1000)

        const { error: insertError } = await adminSupabase
            .from('delivery_qr_nonces')
            .insert({
                nonce,
                order_id: order.id,
                seller_id: order.seller_id,
                buyer_id: order.buyer_id,
                expires_at: expiresAtIso,
                used_at: null,
            })

        if (insertError) {
            console.error('[Delivery QR] Failed to persist nonce:', insertError)
            return NextResponse.json(
                { error: 'Failed to generate delivery QR code.' },
                { status: 500, headers: NO_STORE_HEADERS }
            )
        }

        // Best-effort cleanup of expired nonces for this order
        adminSupabase
            .from('delivery_qr_nonces')
            .delete()
            .eq('order_id', order.id)
            .lt('expires_at', new Date().toISOString())
            .then(() => {})
            .catch(() => {})

        const qrToken = createDeliveryQrToken({
            orderId: order.id,
            sellerId: order.seller_id,
            buyerId: order.buyer_id,
            nonce,
            exp,
        })

        return NextResponse.json(
            {
                qrToken,
                expiresAt: expiresAtIso,
            },
            { status: 200, headers: NO_STORE_HEADERS }
        )
    } catch (error) {
        console.error('[Delivery QR] Unexpected error:', error)
        return NextResponse.json(
            { error: 'Internal server error.' },
            { status: 500, headers: NO_STORE_HEADERS }
        )
    }
}
