import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient } from '@/utils/supabase/server';
import { createNotification } from '@/lib/notifications';
import { verifyDeliveryQrToken, hasPendingOrApprovedRefund } from '@/lib/deliveryQr';
import bcrypt from 'bcryptjs';

const MAX_ATTEMPTS = 5;

function constantTimeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

export async function POST(request) {
    try {
        const supabase = await createClient(request);
        const { data: { user } } = await supabase.auth.getUser();

        if (!user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        let body;
        try {
            body = await request.json();
        } catch {
            return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
        }

        const { orderId, method, pin, otp, verificationCode, code, qrToken } = body || {};

        if (!orderId || typeof orderId !== 'string') {
            return NextResponse.json({ error: 'Order ID is required' }, { status: 400 });
        }

        // Resolve verification method:
        // - Explicit `method` ('pin' | 'otp' | 'qr') is honored strictly.
        // - If `method` is omitted and `qrToken` is provided -> 'qr'.
        // - If `method` is omitted and `otp` is provided -> 'otp'.
        // - If `method` is omitted with `verificationCode`/`pin`/`code` -> 'auto' (checks active OTP first, then Delivery PIN).
        let resolvedMethod;
        if (method !== undefined && method !== null && method !== '') {
            const normalized = String(method).trim().toLowerCase();
            if (!['pin', 'otp', 'qr'].includes(normalized)) {
                return NextResponse.json(
                    { error: 'Invalid verification method. Supported methods: pin, otp, qr.' },
                    { status: 400 }
                );
            }
            resolvedMethod = normalized;
        } else if (qrToken) {
            resolvedMethod = 'qr';
        } else if (otp) {
            resolvedMethod = 'otp';
        } else {
            resolvedMethod = 'auto';
        }

        const adminSupabase = createServiceRoleClient();

        // Fetch order
        const { data: order, error: orderError } = await adminSupabase
            .from('orders')
            .select('*')
            .eq('id', orderId)
            .maybeSingle();

        if (orderError) {
            console.error('Confirm delivery order lookup error:', orderError);
            return NextResponse.json({ error: 'Failed to load order' }, { status: 500 });
        }

        if (!order) {
            return NextResponse.json({ error: 'Order not found' }, { status: 404 });
        }

        // Verify user is the buyer
        if (order.buyer_id !== user.id) {
            return NextResponse.json({ error: 'Only the buyer can confirm delivery' }, { status: 403 });
        }

        let effectiveMethod = resolvedMethod;

        // Verify credentials according to method
        if (resolvedMethod === 'auto') {
            const rawCode = pin ?? verificationCode ?? code;
            const codeValue = rawCode !== undefined && rawCode !== null ? String(rawCode).trim() : '';

            if (!codeValue) {
                return NextResponse.json({ error: 'Delivery PIN or OTP code is required' }, { status: 400 });
            }

            if (order.status !== 'Paid' && order.status !== 'Shipped') {
                return NextResponse.json(
                    { error: `Order must be Paid or Shipped to confirm delivery. Current status: ${order.status}` },
                    { status: 400 }
                );
            }

            const currentAttempts = order.delivery_otp_attempts || 0;
            if (currentAttempts >= MAX_ATTEMPTS) {
                return NextResponse.json({
                    error: 'Too many incorrect attempts. Please request a new code or contact support.'
                }, { status: 429 });
            }

            const hasStoredOtp = Boolean(order.delivery_verification_otp && order.delivery_verification_expires_at);
            const otpIsActive =
                hasStoredOtp && new Date(order.delivery_verification_expires_at).getTime() > Date.now();

            // 1. Check active one-time email OTP first
            let verified = false;
            if (otpIsActive && constantTimeEqual(codeValue, String(order.delivery_verification_otp))) {
                verified = true;
                effectiveMethod = 'otp';
            }

            // 2. Otherwise check buyer's configured Delivery PIN
            let hasPinHash = false;
            if (!verified) {
                const { data: buyerProfile } = await adminSupabase
                    .from('profiles')
                    .select('delivery_pin_hash')
                    .eq('id', user.id)
                    .maybeSingle();

                hasPinHash = Boolean(buyerProfile?.delivery_pin_hash);
                if (hasPinHash) {
                    const pinMatch = await bcrypt.compare(codeValue, buyerProfile.delivery_pin_hash);
                    if (pinMatch) {
                        verified = true;
                        effectiveMethod = 'pin';
                    }
                }
            }

            if (!verified) {
                if (!otpIsActive && !hasPinHash) {
                    if (hasStoredOtp) {
                        return NextResponse.json(
                            { error: 'Delivery OTP has expired. Please request a new code.' },
                            { status: 400 }
                        );
                    }
                    return NextResponse.json(
                        { error: 'Delivery PIN is not set and no active delivery OTP was found. Set a delivery PIN in settings or request a one-time code.' },
                        { status: 400 }
                    );
                }

                await adminSupabase
                    .from('orders')
                    .update({ delivery_otp_attempts: currentAttempts + 1 })
                    .eq('id', orderId);

                const remaining = MAX_ATTEMPTS - currentAttempts - 1;
                const label = otpIsActive && !hasPinHash ? 'delivery OTP' : (!otpIsActive && hasPinHash ? 'delivery PIN' : 'delivery PIN or OTP');
                return NextResponse.json({
                    error: `Incorrect ${label}. ${remaining} attempt${remaining !== 1 ? 's' : ''} remaining.`
                }, { status: 400 });
            }
        } else if (resolvedMethod === 'pin') {
            const rawPin = pin ?? verificationCode ?? code;
            const pinValue = rawPin !== undefined && rawPin !== null ? String(rawPin).trim() : '';

            if (!pinValue) {
                return NextResponse.json({ error: 'Delivery PIN is required' }, { status: 400 });
            }

            if (order.status !== 'Paid' && order.status !== 'Shipped') {
                return NextResponse.json(
                    { error: `Order must be Paid or Shipped to confirm delivery. Current status: ${order.status}` },
                    { status: 400 }
                );
            }

            const { data: buyerProfile, error: profileError } = await adminSupabase
                .from('profiles')
                .select('delivery_pin_hash')
                .eq('id', user.id)
                .single();

            if (profileError || !buyerProfile?.delivery_pin_hash) {
                return NextResponse.json(
                    { error: 'Delivery PIN is not set. Please set a delivery PIN in settings first.' },
                    { status: 400 }
                );
            }

            const currentAttempts = order.delivery_otp_attempts || 0;
            if (currentAttempts >= MAX_ATTEMPTS) {
                return NextResponse.json({
                    error: 'Too many incorrect attempts. Please contact support or request assistance.'
                }, { status: 429 });
            }

            const pinMatch = await bcrypt.compare(pinValue, buyerProfile.delivery_pin_hash);
            if (!pinMatch) {
                await adminSupabase
                    .from('orders')
                    .update({ delivery_otp_attempts: currentAttempts + 1 })
                    .eq('id', orderId);

                const remaining = MAX_ATTEMPTS - currentAttempts - 1;
                return NextResponse.json({
                    error: `Incorrect delivery PIN. ${remaining} attempt${remaining !== 1 ? 's' : ''} remaining.`
                }, { status: 400 });
            }
        } else if (resolvedMethod === 'otp') {
            const rawOtp = otp ?? verificationCode ?? code;
            const otpValue = rawOtp !== undefined && rawOtp !== null ? String(rawOtp).trim() : '';

            if (!otpValue) {
                return NextResponse.json({ error: 'Delivery OTP is required' }, { status: 400 });
            }

            if (order.status !== 'Paid' && order.status !== 'Shipped') {
                return NextResponse.json(
                    { error: `Order must be Paid or Shipped to confirm delivery. Current status: ${order.status}` },
                    { status: 400 }
                );
            }

            const currentAttempts = order.delivery_otp_attempts || 0;
            if (currentAttempts >= MAX_ATTEMPTS) {
                return NextResponse.json({
                    error: 'Too many incorrect attempts. Please request a new code or contact support.'
                }, { status: 429 });
            }

            if (!order.delivery_verification_otp || !order.delivery_verification_expires_at) {
                return NextResponse.json(
                    { error: 'No active delivery OTP found. Please request a verification code first.' },
                    { status: 400 }
                );
            }

            if (new Date(order.delivery_verification_expires_at).getTime() <= Date.now()) {
                return NextResponse.json(
                    { error: 'Delivery OTP has expired. Please request a new code.' },
                    { status: 400 }
                );
            }

            const otpMatch = constantTimeEqual(otpValue, String(order.delivery_verification_otp));
            if (!otpMatch) {
                await adminSupabase
                    .from('orders')
                    .update({ delivery_otp_attempts: currentAttempts + 1 })
                    .eq('id', orderId);

                const remaining = MAX_ATTEMPTS - currentAttempts - 1;
                return NextResponse.json({
                    error: `Incorrect delivery OTP. ${remaining} attempt${remaining !== 1 ? 's' : ''} remaining.`
                }, { status: 400 });
            }
        } else if (resolvedMethod === 'qr') {
            const tokenValue = typeof qrToken === 'string' ? qrToken.trim() : '';
            if (!tokenValue) {
                return NextResponse.json({ error: 'qrToken is required for QR delivery confirmation.' }, { status: 400 });
            }

            if (order.status !== 'Shipped') {
                return NextResponse.json(
                    { error: `Order must be Shipped to confirm delivery via QR. Current status: ${order.status}` },
                    { status: 400 }
                );
            }

            if (order.escrow_status && order.escrow_status !== 'Held') {
                return NextResponse.json(
                    { error: `Order escrow is not Held. Current escrow status: ${order.escrow_status}` },
                    { status: 400 }
                );
            }

            const hasDispute = await hasPendingOrApprovedRefund(adminSupabase, order);
            if (hasDispute) {
                return NextResponse.json(
                    { error: 'Cannot confirm delivery via QR while a refund dispute is pending or approved.' },
                    { status: 400 }
                );
            }

            const verified = verifyDeliveryQrToken(tokenValue);
            if (!verified.valid) {
                return NextResponse.json({ error: verified.error }, { status: 401 });
            }

            const { payload } = verified;
            if (
                payload.orderId !== order.id ||
                payload.buyerId !== order.buyer_id ||
                payload.sellerId !== order.seller_id
            ) {
                return NextResponse.json(
                    { error: 'Delivery QR code does not match this order.' },
                    { status: 403 }
                );
            }

            // Atomically mark nonce as consumed to prevent replay
            const nowIso = new Date().toISOString();
            const { data: consumedNonce, error: nonceError } = await adminSupabase
                .from('delivery_qr_nonces')
                .update({ used_at: nowIso })
                .eq('nonce', payload.nonce)
                .eq('order_id', order.id)
                .eq('buyer_id', order.buyer_id)
                .eq('seller_id', order.seller_id)
                .is('used_at', null)
                .gt('expires_at', nowIso)
                .select('nonce')
                .maybeSingle();

            if (nonceError) {
                console.error('[Confirm Delivery QR] Nonce consumption error:', nonceError);
                return NextResponse.json({ error: 'Failed to verify delivery QR code.' }, { status: 500 });
            }

            if (!consumedNonce) {
                return NextResponse.json(
                    { error: 'Delivery QR code has already been used or expired.' },
                    { status: 401 }
                );
            }
        }

        // Try Atomic Escrow Release via PostgreSQL RPC first
        const { data: rpcResult, error: rpcError } = await adminSupabase.rpc('execute_escrow_release', {
            p_order_id: orderId,
            p_buyer_id: user.id
        });

        if (!rpcError && rpcResult && rpcResult.success) {
            const { data: refreshedOrder } = await adminSupabase
                .from('orders')
                .select('id, status, escrow_status, escrow_released_at, buyer_id, seller_id, product_id, total_amount, seller_payout_amount, updated_at')
                .eq('id', orderId)
                .maybeSingle();

            return NextResponse.json({
                ok: true,
                success: true,
                message: 'Delivery confirmed and escrow released successfully',
                order: refreshedOrder || {
                    id: order.id,
                    status: 'Delivered',
                    escrow_status: 'Released',
                },
            });
        }

        const isRecoverableRpcError =
            rpcError &&
            (rpcError.message?.includes('function public.execute_escrow_release') ||
                rpcError.message?.includes('does not exist') ||
                rpcError.message?.includes('refund_status'));

        if (rpcError && !isRecoverableRpcError) {
            return NextResponse.json({ error: rpcError.message }, { status: 400 });
        }

        // Fallback: Atomic status update guard
        const baseUpdatePayload = {
            status: 'Delivered',
            escrow_status: 'Released',
            escrow_released_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            delivery_verification_otp: null,
            delivery_verification_expires_at: null,
            delivery_otp_attempts: 0,
        };

        const allowedStatuses = resolvedMethod === 'qr' ? ['Shipped'] : ['Paid', 'Shipped'];

        let { data: updatedOrder, error: orderUpdateError } = await adminSupabase
            .from('orders')
            .update({
                ...baseUpdatePayload,
                refund_status: order.refund_status === 'Requested' ? 'Rejected' : order.refund_status,
            })
            .eq('id', order.id)
            .in('status', allowedStatuses)
            .eq('escrow_status', 'Held')
            .select()
            .maybeSingle();

        if (orderUpdateError && orderUpdateError.code === '42703') {
            const retryResult = await adminSupabase
                .from('orders')
                .update(baseUpdatePayload)
                .eq('id', order.id)
                .in('status', allowedStatuses)
                .eq('escrow_status', 'Held')
                .select()
                .maybeSingle();
            updatedOrder = retryResult.data;
            orderUpdateError = retryResult.error;
        }

        if (orderUpdateError || !updatedOrder) {
            return NextResponse.json({
                error: 'Order is not eligible for delivery confirmation or already processed.'
            }, { status: 400 });
        }

        // Release escrow funds to seller wallet automatically
        try {
            let { data: wallet, error: walletFetchError } = await adminSupabase
                .from('wallets')
                .select('*')
                .eq('user_id', order.seller_id)
                .single();

            if (walletFetchError && walletFetchError.code !== 'PGRST116') {
                console.error('Error fetching seller wallet:', walletFetchError);
            } else {
                if (!wallet) {
                    const { data: newWallet, error: walletCreateError } = await adminSupabase
                        .from('wallets')
                        .insert({
                            user_id: order.seller_id,
                            balance: 0,
                            pending_balance: 0,
                            currency: 'GHS',
                        })
                        .select()
                        .single();

                    if (walletCreateError) {
                        console.error('Error creating seller wallet:', walletCreateError);
                    } else {
                        wallet = newWallet;
                    }
                }

                if (wallet) {
                    const payoutAmount = parseFloat(order.seller_payout_amount ?? order.total_amount ?? 0) || 0;
                    const currentBalance = parseFloat(wallet.balance || 0);
                    const currentPending = parseFloat(wallet.pending_balance || 0);
                    const newBalance = currentBalance + payoutAmount;
                    const newPending = Math.max(0, currentPending - payoutAmount);

                    const { error: walletUpdateError } = await adminSupabase
                        .from('wallets')
                        .update({
                            balance: newBalance,
                            pending_balance: newPending,
                            updated_at: new Date().toISOString(),
                        })
                        .eq('id', wallet.id);

                    if (walletUpdateError) {
                        console.error('Error updating seller wallet balance:', walletUpdateError);
                    } else {
                        await adminSupabase.from('wallet_transactions').insert({
                            wallet_id: wallet.id,
                            order_id: order.id,
                            transaction_type: 'Credit',
                            amount: payoutAmount,
                            balance_before: currentBalance,
                            balance_after: newBalance,
                            status: 'Completed',
                            reference: order.id,
                            description: 'Escrow Released',
                            admin_notes: `Escrow released automatically upon delivery confirmation (${effectiveMethod})`,
                        });

                        await createNotification(adminSupabase, {
                            userId: order.seller_id,
                            type: 'EscrowReleased',
                            title: 'Escrow Released',
                            message: `GHS ${payoutAmount.toFixed(2)} has been released to your wallet for order #${order.id.slice(0, 8)}.`,
                            relatedOrderId: order.id,
                        });
                    }
                }
            }
        } catch (escrowError) {
            console.error('Escrow release process error:', escrowError);
        }

        // Record status change in history
        const { error: historyError } = await adminSupabase
            .from('order_status_history')
            .insert({
                order_id: order.id,
                old_status: order.status,
                new_status: 'Delivered',
                changed_by: user.id,
                notes: `Delivery confirmed by buyer (${effectiveMethod})`,
            });

        if (historyError) {
            console.error('Error recording order status history:', historyError);
        }

        // Create notification for seller & trigger push
        try {
            await createNotification(adminSupabase, {
                userId: order.seller_id,
                type: 'DeliveryConfirmed',
                title: 'Delivery Confirmed',
                message: `The buyer has confirmed delivery for order #${order.id.slice(0, 8)}.`,
                relatedOrderId: order.id,
            });
        } catch (notificationError) {
            console.error('Error creating notification:', notificationError);
        }

        return NextResponse.json({
            ok: true,
            success: true,
            message: 'Delivery confirmed successfully',
            order: {
                id: updatedOrder.id,
                status: updatedOrder.status,
                escrow_status: updatedOrder.escrow_status,
                escrow_released_at: updatedOrder.escrow_released_at,
                buyer_id: updatedOrder.buyer_id,
                seller_id: updatedOrder.seller_id,
                product_id: updatedOrder.product_id,
                total_amount: updatedOrder.total_amount,
                seller_payout_amount: updatedOrder.seller_payout_amount,
                updated_at: updatedOrder.updated_at,
            },
        });
    } catch (error) {
        console.error('Confirm delivery error:', error);
        return NextResponse.json(
            {
                error: error.message || 'Failed to confirm delivery',
                details: process.env.NODE_ENV === 'development' ? error.stack : undefined,
            },
            { status: 500 }
        );
    }
}
