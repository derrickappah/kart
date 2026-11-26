import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { verifyAppCheck } from '@/lib/appCheck';
import { isValidUuid } from '@/lib/pagination';
import { Resend } from 'resend';

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(request, 'otp', { userId });
    if (!rl.allowed) return rl.response;

    const appCheck = await verifyAppCheck(request, { routeTag: 'send-delivery-otp' });
    if (!appCheck.ok) return appCheck.response;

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
      .select('id, buyer_id, status, buyer:profiles!orders_buyer_id_profiles_fkey(email, display_name)')
      .eq('id', orderId)
      .maybeSingle();

    if (orderError || !order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    if (order.buyer_id !== userId) {
      return NextResponse.json({ error: 'Only the buyer can request a verification code' }, { status: 403 });
    }
    if (order.status !== 'Paid' && order.status !== 'Shipped') {
      return NextResponse.json(
        { error: `Order must be Paid or Shipped to request a delivery code. Current status: ${order.status}` },
        { status: 400 }
      );
    }

    let recipientEmail = order.buyer?.email;
    if (!recipientEmail) {
      const { data: authUser } = await adminSupabase.auth.admin.getUserById(userId);
      recipientEmail = authUser?.user?.email;
    }
    if (!recipientEmail) {
      return NextResponse.json({ error: 'No email address found for your account.' }, { status: 400 });
    }

    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: 'Email service is not configured. Please use your Delivery PIN or QR handover.' },
        { status: 503 }
      );
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    const resend = new Resend(apiKey);
    const { error: emailError } = await resend.emails.send({
      from: 'Kart <noreply@kart.cx>',
      to: [recipientEmail],
      subject: 'Verify your order delivery - Kart',
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 20px;">
          <p style="color: #333; font-size: 15px; margin: 0 0 16px;">Hi there,</p>
          <p style="color: #333; font-size: 15px; margin: 0 0 16px;">Here's your delivery verification code for order <strong>#${order.id.slice(0, 8)}</strong>:</p>
          <div style="background: #f5f5f5; padding: 20px; text-align: center; margin: 20px 0; border-radius: 6px;">
            <span style="font-size: 32px; font-weight: 700; letter-spacing: 6px; color: #111;">${otp}</span>
          </div>
          <p style="color: #555; font-size: 14px; margin: 0 0 8px;">This code expires in 10 minutes.</p>
          <p style="color: #888; font-size: 13px; margin: 0;">If you didn't request this, you can safely ignore this email.</p>
        </div>
      `,
    });

    if (emailError) {
      return NextResponse.json({ error: 'Failed to send delivery verification email.' }, { status: 502 });
    }

    // Only reset delivery_otp_attempts — never reset delivery_pin_attempts!
    const { error: updateError } = await adminSupabase
      .from('orders')
      .update({
        delivery_verification_otp: otp,
        delivery_verification_expires_at: expiresAt,
        delivery_otp_attempts: 0,
      })
      .eq('id', orderId);

    if (updateError) {
      return NextResponse.json({ error: 'Failed to store verification code' }, { status: 500 });
    }

    await adminSupabase.from('order_status_history').insert({
      order_id: order.id,
      old_status: order.status,
      new_status: order.status,
      changed_by: userId,
      notes: 'Delivery verification code requested',
    });

    return NextResponse.json({
      ok: true,
      success: true,
      expiresAt,
      message: 'Delivery verification code dispatched to email',
    });
  } catch (error) {
    console.error('Send OTP error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
