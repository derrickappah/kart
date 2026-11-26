import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { invalidateProfileCache } from '@/lib/cache';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };
const SAFE_PROFILE_PAYMENT_COLUMNS = 'id, display_name, email, campus, bank_account_details, momo_details, updated_at';

function sanitizeShortField(val, maxLen) {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
    }

    const rl = await enforceRateLimit(request, 'mutation', { userId: user.id });
    if (!rl.allowed) return rl.response;

    const body = await request.json().catch(() => ({}));
    const {
      bank_account_number,
      bank_code,
      bank_account_name,
      momo_number,
      momo_network,
      momo_name
    } = body;

    // Get current profile to preserve other data
    const { data: currentProfile, error: fetchError } = await supabase
      .from('profiles')
      .select('bank_account_details, momo_details')
      .eq('id', user.id)
      .single();

    if (fetchError) {
      console.error('Error fetching profile:', fetchError);
      return NextResponse.json(
        { error: 'Failed to fetch profile' },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    // Prepare payment details objects - merge with existing data
    const existingBankDetails = currentProfile?.bank_account_details || {};
    const bankAccountDetails = { ...existingBankDetails };

    if (bank_account_number !== undefined) {
      bankAccountDetails.account_number = sanitizeShortField(bank_account_number, 64);
    }
    if (bank_code !== undefined) {
      bankAccountDetails.bank_code = sanitizeShortField(bank_code, 64);
    }
    if (bank_account_name !== undefined) {
      bankAccountDetails.account_name = sanitizeShortField(bank_account_name, 120);
    }

    const existingMomoDetails = currentProfile?.momo_details || {};
    const momoDetails = { ...existingMomoDetails };

    if (momo_number !== undefined) {
      momoDetails.number = sanitizeShortField(momo_number, 32);
    }
    if (momo_network !== undefined) {
      momoDetails.network = sanitizeShortField(momo_network, 32);
    }
    if (momo_name !== undefined) {
      momoDetails.name = sanitizeShortField(momo_name, 120);
    }

    const updatePayload = {
      bank_account_details: bankAccountDetails,
      momo_details: momoDetails,
      updated_at: new Date().toISOString(),
    };

    // Explicitly project safe columns so delivery_pin_hash is never exposed
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .update(updatePayload)
      .eq('id', user.id)
      .select(SAFE_PROFILE_PAYMENT_COLUMNS)
      .single();

    if (profileError) {
      console.error('Error updating payment details:', profileError);
      return NextResponse.json(
        { error: 'Failed to update payment details' },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    await invalidateProfileCache(user.id).catch(() => {});

    return NextResponse.json({
      success: true,
      profile,
    }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error('Payment details update error:', error);
    return NextResponse.json(
      { error: 'Failed to update payment details' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
