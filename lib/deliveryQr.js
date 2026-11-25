import crypto from 'crypto'

export const DELIVERY_QR_TTL_MS = 10 * 60 * 1000 // 10 minutes
const TOKEN_PREFIX = 'kartqr1'

function getSigningKey() {
    if (process.env.DELIVERY_QR_SECRET) {
        return Buffer.from(process.env.DELIVERY_QR_SECRET, 'utf8')
    }
    if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
        // Domain-separated key derived from server-only service role secret
        return crypto
            .createHmac('sha256', 'kart-delivery-qr-signing-key-v1')
            .update(process.env.SUPABASE_SERVICE_ROLE_KEY)
            .digest()
    }
    throw new Error('Delivery QR signing secret is not configured.')
}

function signInput(input) {
    return crypto
        .createHmac('sha256', getSigningKey())
        .update(input)
        .digest('base64url')
}

export function createDeliveryQrToken({ orderId, sellerId, buyerId, nonce, exp }) {
    const payload = { orderId, sellerId, buyerId, nonce, exp }
    const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
    const signingInput = `${TOKEN_PREFIX}.${payloadB64}`
    const signatureB64 = signInput(signingInput)
    return `${signingInput}.${signatureB64}`
}

export function verifyDeliveryQrToken(token) {
    if (typeof token !== 'string' || !token.trim()) {
        return { valid: false, error: 'Invalid delivery QR token.' }
    }

    const parts = token.trim().split('.')
    if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) {
        return { valid: false, error: 'Invalid delivery QR token format.' }
    }

    const [prefix, payloadB64, signatureB64] = parts
    const expectedSig = signInput(`${prefix}.${payloadB64}`)

    const expectedBuf = Buffer.from(expectedSig, 'utf8')
    const actualBuf = Buffer.from(signatureB64, 'utf8')
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
        return { valid: false, error: 'Invalid delivery QR token signature.' }
    }

    let payload
    try {
        payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'))
    } catch {
        return { valid: false, error: 'Malformed delivery QR token payload.' }
    }

    if (
        !payload ||
        typeof payload.orderId !== 'string' ||
        typeof payload.sellerId !== 'string' ||
        typeof payload.buyerId !== 'string' ||
        typeof payload.nonce !== 'string' ||
        typeof payload.exp !== 'number'
    ) {
        return { valid: false, error: 'Incomplete delivery QR token claims.' }
    }

    if (payload.exp * 1000 <= Date.now()) {
        return { valid: false, error: 'Delivery QR token has expired.' }
    }

    return { valid: true, payload }
}

export async function hasPendingOrApprovedRefund(adminSupabase, order) {
    const refundStatus = (order?.refund_status || '').toLowerCase()
    if (refundStatus === 'requested' || refundStatus === 'approved' || refundStatus === 'refunded') {
        return true
    }

    const { data, error } = await adminSupabase
        .from('refund_requests')
        .select('id')
        .eq('order_id', order.id)
        .in('status', ['Pending', 'Approved'])
        .limit(1)

    if (error) {
        if (error.code === '42P01') {
            return false
        }
        console.error('[DeliveryQR] Refund check query failed:', error)
        throw error
    }

    return Array.isArray(data) && data.length > 0
}
