import { createNotification } from '@/lib/notifications'

/**
 * Safely and idempotently refunds a late Paystack payment that arrives for an
 * already-Cancelled order by crediting the buyer's KART wallet once.
 *
 * Uses an atomic conditional update on orders.escrow_status ('Refunded') so
 * concurrent verify + webhook deliveries can never double-credit the buyer.
 */
export async function handleLatePaymentForCancelledOrder({
    adminSupabase,
    order,
    reference,
    paystackTransactionId,
    paidAmount,
    source = 'paystack',
}) {
    const refundAmount = Number(paidAmount)
    if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
        return { refunded: false, alreadyRefunded: false, reason: 'invalid_amount' }
    }

    // 1. Atomically claim the late-payment refund on this Cancelled order
    const { data: claimedOrder, error: claimError } = await adminSupabase
        .from('orders')
        .update({
            escrow_status: 'Refunded',
            paystack_transaction_id: paystackTransactionId ? String(paystackTransactionId) : order.paystack_transaction_id,
            updated_at: new Date().toISOString(),
        })
        .eq('id', order.id)
        .in('status', ['Cancelled', 'cancelled'])
        .or('escrow_status.is.null,escrow_status.neq.Refunded')
        .select('id')
        .maybeSingle()

    if (claimError) {
        console.error('[LatePaymentRefund] Failed to claim order refund:', claimError)
        throw claimError
    }

    if (!claimedOrder) {
        console.log('[LatePaymentRefund] Late payment already refunded for cancelled order:', order.id)
        return { refunded: false, alreadyRefunded: true }
    }

    const refundRef = `late_refund_${reference || order.id}`

    // 2. Secondary idempotency guard on wallet_transactions
    const { data: existingTx } = await adminSupabase
        .from('wallet_transactions')
        .select('id')
        .eq('reference', refundRef)
        .maybeSingle()

    if (existingTx) {
        return { refunded: false, alreadyRefunded: true }
    }

    // 3. Get or create buyer wallet
    let { data: wallet, error: walletError } = await adminSupabase
        .from('wallets')
        .select('*')
        .eq('user_id', order.buyer_id)
        .single()

    if (walletError && walletError.code === 'PGRST116') {
        const { data: newWallet, error: createError } = await adminSupabase
            .from('wallets')
            .insert({
                user_id: order.buyer_id,
                balance: 0,
                pending_balance: 0,
                currency: order.currency || 'GHS',
            })
            .select()
            .single()

        if (createError) {
            console.error('[LatePaymentRefund] Failed to create buyer wallet:', createError)
            throw createError
        }
        wallet = newWallet
    } else if (walletError) {
        console.error('[LatePaymentRefund] Failed to fetch buyer wallet:', walletError)
        throw walletError
    }

    const balanceBefore = parseFloat(wallet.balance || 0)
    const balanceAfter = balanceBefore + refundAmount

    // 4. Credit buyer wallet
    const { error: creditError } = await adminSupabase
        .from('wallets')
        .update({
            balance: balanceAfter,
            updated_at: new Date().toISOString(),
        })
        .eq('id', wallet.id)

    if (creditError) {
        console.error('[LatePaymentRefund] Failed to credit buyer wallet:', creditError)
        throw creditError
    }

    // 5. Record ledger transaction
    const { error: txError } = await adminSupabase.from('wallet_transactions').insert({
        wallet_id: wallet.id,
        order_id: order.id,
        transaction_type: 'Credit',
        amount: refundAmount,
        balance_before: balanceBefore,
        balance_after: balanceAfter,
        status: 'Completed',
        reference: refundRef,
        description: 'Late Payment Refund (Cancelled Order)',
        admin_notes: `Late Paystack payment (${reference}) received for cancelled order #${order.id.slice(0, 8)} via ${source}; refunded to buyer wallet.`,
    })

    if (txError) {
        console.error('[LatePaymentRefund] Error recording wallet transaction:', txError)
    }

    // 6. Record order status history
    await adminSupabase.from('order_status_history').insert({
        order_id: order.id,
        old_status: 'Cancelled',
        new_status: 'Cancelled',
        changed_by: null,
        notes: `Late Paystack payment (${reference}) received after cancellation; GHS ${refundAmount.toFixed(2)} refunded to buyer wallet (${source}).`,
    })

    // 7. Notify buyer
    try {
        await createNotification(adminSupabase, {
            userId: order.buyer_id,
            type: 'Refunded',
            title: 'Payment Refunded to Wallet',
            message: `Order #${order.id.slice(0, 8)} was already cancelled, so your payment of GHS ${refundAmount.toFixed(2)} has been refunded to your Kart wallet.`,
            relatedOrderId: order.id,
        })
    } catch (notifErr) {
        console.error('[LatePaymentRefund] Notification error:', notifErr)
    }

    return { refunded: true, alreadyRefunded: false, amount: refundAmount }
}
