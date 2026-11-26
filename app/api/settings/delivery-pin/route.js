import { NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createClient, createServiceRoleClient } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { invalidateProfileCache } from '@/lib/cache';
import bcrypt from 'bcryptjs';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

async function verifyAccountPassword(email, password) {
  if (!email || !password) return false;
  const authVerifier = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    }
  );
  const { error } = await authVerifier.auth.signInWithPassword({
    email,
    password,
  });
  return !error;
}

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
    }

    const rl = await enforceRateLimit(request, 'otpVerify', { userId: user.id });
    if (!rl.allowed) return rl.response;

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    // Accept both web ({ currentPin, newPin }) and mobile ({ pin, currentPassword } / { current_pin, new_pin }) field names
    const rawNewPin = body?.newPin ?? body?.pin ?? body?.new_pin ?? body?.deliveryPin;
    const rawCurrentPin = body?.currentPin ?? body?.current_pin ?? body?.oldPin ?? body?.old_pin;
    const rawCurrentPassword = body?.currentPassword ?? body?.current_password ?? body?.password;
    const newPin = rawNewPin !== undefined && rawNewPin !== null ? String(rawNewPin).trim() : '';
    const currentPin = rawCurrentPin !== undefined && rawCurrentPin !== null ? String(rawCurrentPin).trim() : '';
    const currentPassword = rawCurrentPassword !== undefined && rawCurrentPassword !== null ? String(rawCurrentPassword) : '';

    if (!newPin) {
      return NextResponse.json(
        { error: 'New PIN is required' },
        { status: 400 }
      );
    }

    if (!/^\d{6}$/.test(newPin)) {
      return NextResponse.json(
        { error: 'PIN must be exactly 6 digits (0-9)' },
        { status: 400 }
      );
    }

    // Use service role client to read/write profiles delivery_pin_hash
    const adminSupabase = createServiceRoleClient();

    // 1. Fetch current profile to see if a PIN is already configured
    const { data: profile, error: profileError } = await adminSupabase
      .from('profiles')
      .select('delivery_pin_hash')
      .eq('id', user.id)
      .single();

    if (profileError) {
      console.error('Error fetching profile for PIN update:', profileError);
      return NextResponse.json(
        { error: 'Failed to fetch user profile' },
        { status: 500 }
      );
    }

    // 2. If a PIN is already configured, verify identity via currentPin or currentPassword
    if (profile?.delivery_pin_hash) {
      if (currentPin) {
        const matches = await bcrypt.compare(currentPin, profile.delivery_pin_hash);
        if (!matches) {
          return NextResponse.json(
            { error: 'Incorrect current PIN' },
            { status: 400 }
          );
        }
      } else if (currentPassword) {
        if (!user.email) {
          return NextResponse.json(
            { error: 'Password verification is unavailable for this account. Please enter your current PIN.' },
            { status: 400 }
          );
        }
        const passwordValid = await verifyAccountPassword(user.email, currentPassword);
        if (!passwordValid) {
          return NextResponse.json(
            { error: 'Incorrect account password' },
            { status: 400 }
          );
        }
      } else {
        return NextResponse.json(
          { error: 'Current PIN or account password is required to change your delivery PIN' },
          { status: 400 }
        );
      }
    }

    // 3. Hash the new PIN
    const hashedPin = await bcrypt.hash(newPin, 10);

    // 4. Update the profile
    const { error: updateError } = await adminSupabase
      .from('profiles')
      .update({
        delivery_pin_hash: hashedPin,
        updated_at: new Date().toISOString(),
      })
      .eq('id', user.id);

    if (updateError) {
      console.error('Error updating delivery PIN hash:', updateError);
      return NextResponse.json(
        { error: 'Failed to save delivery PIN' },
        { status: 500 }
      );
    }

    await invalidateProfileCache(user.id).catch(() => {});

    return NextResponse.json({
      ok: true,
      success: true,
      hasPin: true,
      message: profile?.delivery_pin_hash
        ? 'Delivery PIN updated successfully'
        : 'Delivery PIN configured successfully',
    }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error('Delivery PIN update error:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to update delivery PIN' },
      { status: 500 }
    );
  }
}
