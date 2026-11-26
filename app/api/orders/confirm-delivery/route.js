import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { verifyDeliveryQrToken, hasPendingOrApprovedRefund } from '@/lib/deliveryQr';
import { enforceRateLimit } from '@/lib/rateLimit';
import { isValidUuid } from '@/lib/pagination';
import bcrypt from 'bcryptjs';

const MAX_ATTEMPTS = 5;

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function trackFailedAttempt(adminSupabase, orderId, kind) {
  const { data, error } = await adminSupabase.rpc('increment_delivery_verification_attempts', {
    p_order_id: orderId,
    p_kind: kind,
    p_max_attempts: MAX_ATTEMPTS,
  });
  if (!error && data) return data;

  const col = kind === 'pin' ? 'delivery_pin_attempts' : 'delivery_otp_attempts';
  const { data: current } = await adminSupabase.from('orders').select(col).eq('id', orderId).maybeSingle();
  const nextAttempts = Number(current?.[col] || 0) + 1;
  await adminSupabase.from('orders').update({ [col]: nextAttempts }).eq('id', orderId);
  return {
    locked: nextAttempts >= MAX_ATTEMPTS,
    attempts: nextAttempts,
    remaining: Math.max(0, MAX_ATTEMPTS - nextAttempts),
  };
}

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(request, 'otpVerify', { userId });
    if (!rl.allowed) return rl.response;

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const { orderId, method, pin, otp, verificationCode, code, qrToken } = body || {};
    if (!orderId || !isValidUuid(orderId)) {
      return NextResponse.json({ error: 'Valid Order ID is required' }, { status: 400 });
    }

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
    const { data: order, error: orderError } = await adminSupabase
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .maybeSingle();

    if (orderError) {
      return NextResponse.json({ error: 'Failed to load order' }, { status: 500 });
    }
    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    if (order.buyer_id !== userId) {
      return NextResponse.json({ error: 'Only the buyer can confirm delivery' }, { status: 403 });
    }

    const hasDispute = await hasPendingOrApprovedRefund(adminSupabase, order);
    if (hasDispute && String(order.refund_status || '').toLowerCase() === 'approved') {
      return NextResponse.json(
        { error: 'Cannot confirm delivery on an order with an approved refund.' },
        { status: 400 }
      );
    }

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

      const otpLocked = Number(order.delivery_otp_attempts || 0) >= MAX_ATTEMPTS;
      const pinLocked =
        Number(order.delivery_pin_attempts || 0) >= MAX_ATTEMPTS ||
        (order.delivery_pin_locked_until && new Date(order.delivery_pin_locked_until).getTime() > Date.now());

      const hasStoredOtp = Boolean(order.delivery_verification_otp && order.delivery_verification_expires_at);
      const otpIsActive =
        !otpLocked && hasStoredOtp && new Date(order.delivery_verification_expires_at).getTime() > Date.now();

      let verified = false;
      if (otpIsActive && constantTimeEqual(codeValue, String(order.delivery_verification_otp))) {
        verified = true;
      }

      let hasPinHash = false;
      if (!verified && !pinLocked) {
        const { data: buyerProfile } = await adminSupabase
          .from('profiles')
          .select('delivery_pin_hash')
          .eq('id', userId)
          .maybeSingle();

        hasPinHash = Boolean(buyerProfile?.delivery_pin_hash);
        if (hasPinHash && (await bcrypt.compare(codeValue, buyerProfile.delivery_pin_hash))) {
          verified = true;
        }
      }

      if (!verified) {
        if (otpLocked && pinLocked) {
          return NextResponse.json(
            { error: 'Too many incorrect attempts. Please contact support or wait before trying again.' },
            { status: 429 }
          );
        }
        if (!otpIsActive && !hasPinHash) {
          return NextResponse.json(
            {
              error: hasStoredOtp
                ? 'Delivery OTP has expired. Please request a new code.'
                : 'Delivery PIN is not set and no active delivery OTP was found.',
            },
            { status: 400 }
          );
        }
        const track = await trackFailedAttempt(adminSupabase, orderId, hasPinHash && !otpIsActive ? 'pin' : 'otp');
        if (track.locked) {
          return NextResponse.json(
            { error: 'Too many incorrect attempts. Please request a new code or wait 15 minutes.' },
            { status: 429 }
          );
        }
        return NextResponse.json(
          { error: `Incorrect delivery PIN or OTP. ${track.remaining} attempt${track.remaining !== 1 ? 's' : ''} remaining.` },
          { status: 400 }
        );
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

      if (
        Number(order.delivery_pin_attempts || 0) >= MAX_ATTEMPTS ||
        (order.delivery_pin_locked_until && new Date(order.delivery_pin_locked_until).getTime() > Date.now())
      ) {
        return NextResponse.json({ error: 'Too many incorrect PIN attempts. Try again later.' }, { status: 429 });
      }

      const { data: buyerProfile } = await adminSupabase
        .from('profiles')
        .select('delivery_pin_hash')
        .eq('id', userId)
        .maybeSingle();

      if (!buyerProfile?.delivery_pin_hash) {
        return NextResponse.json(
          { error: 'Delivery PIN is not set. Please set a delivery PIN in settings first.' },
          { status: 400 }
        );
      }

      if (!(await bcrypt.compare(pinValue, buyerProfile.delivery_pin_hash))) {
        const track = await trackFailedAttempt(adminSupabase, orderId, 'pin');
        if (track.locked) {
          return NextResponse.json({ error: 'Too many incorrect PIN attempts. Locked for 15 minutes.' }, { status: 429 });
        }
        return NextResponse.json(
          { error: `Incorrect delivery PIN. ${track.remaining} attempt${track.remaining !== 1 ? 's' : ''} remaining.` },
          { status: 400 }
        );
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
      if (Number(order.delivery_otp_attempts || 0) >= MAX_ATTEMPTS) {
        return NextResponse.json(
          { error: 'Too many incorrect attempts. Please request a new code or contact support.' },
          { status: 429 }
        );
      }
      if (!order.delivery_verification_otp || !order.delivery_verification_expires_at) {
        return NextResponse.json({ error: 'No active delivery OTP found. Please request a code first.' }, { status: 400 });
      }
      if (new Date(order.delivery_verification_expires_at).getTime() <= Date.now()) {
        return NextResponse.json({ error: 'Delivery OTP has expired. Please request a new code.' }, { status: 400 });
      }
      if (!constantTimeEqual(otpValue, String(order.delivery_verification_otp))) {
        const track = await trackFailedAttempt(adminSupabase, orderId, 'otp');
        if (track.locked) {
          return NextResponse.json({ error: 'Too many incorrect attempts. Please request a new code.' }, { status: 429 });
        }
        return NextResponse.json(
          { error: `Incorrect delivery OTP. ${track.remaining} attempt${track.remaining !== 1 ? 's' : ''} remaining.` },
          { status: 400 }
        );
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
      if (payload.orderId !== order.id || payload.buyerId !== order.buyer_id || payload.sellerId !== order.seller_id) {
        return NextResponse.json({ error: 'Delivery QR code does not match this order.' }, { status: 403 });
      }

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
        return NextResponse.json({ error: 'Failed to verify delivery QR code.' }, { status: 500 });
      }
      if (!consumedNonce) {
        return NextResponse.json({ error: 'Delivery QR code has already been used or expired.' }, { status: 401 });
      }
    }

    const { data: rpcResult, error: rpcError } = await adminSupabase.rpc('execute_escrow_release', {
      p_order_id: orderId,
      p_buyer_id: userId,
    });

    if (rpcError || !rpcResult?.success) {
      return NextResponse.json(
        { error: rpcError?.message || 'Failed to release escrow' },
        { status: 400 }
      );
    }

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
  } catch (error) {
    console.error('Confirm delivery error:', error);
    return NextResponse.json({ error: 'Failed to confirm delivery' }, { status: 500 });
  }
}
