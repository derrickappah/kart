import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { invalidateProfileCache } from '@/lib/cache';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };
const SAFE_PROFILE_COLUMNS = 'id, display_name, email, campus, avatar_url, updated_at';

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
    const { display_name, campus } = body;

    // Build update payload - handle empty strings properly with length caps
    const updatePayload = {};

    if (display_name !== undefined) {
      updatePayload.display_name = (typeof display_name === 'string' && display_name.trim().slice(0, 100)) || null;
    }
    if (campus !== undefined) {
      updatePayload.campus = (typeof campus === 'string' && campus.trim().slice(0, 120)) || null;
    }

    // Ensure we have at least one field to update
    if (Object.keys(updatePayload).length === 0) {
      return NextResponse.json(
        { error: 'No fields to update' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    updatePayload.updated_at = new Date().toISOString();

    // Update profile with explicit safe columns (never return delivery_pin_hash)
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .update(updatePayload)
      .eq('id', user.id)
      .select(SAFE_PROFILE_COLUMNS)
      .single();

    if (profileError) {
      console.error('Error updating profile:', profileError);
      return NextResponse.json(
        { error: 'Failed to update profile' },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    // Update user metadata if display_name was provided and is not null
    if (display_name !== undefined && updatePayload.display_name) {
      const { error: metadataError } = await supabase.auth.updateUser({
        data: { full_name: updatePayload.display_name }
      });

      if (metadataError) {
        console.error('Error updating user metadata:', metadataError);
      }
    }

    await invalidateProfileCache(user.id).catch(() => {});

    return NextResponse.json({
      success: true,
      profile,
    }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error('Profile update error:', error);
    return NextResponse.json(
      { error: 'Failed to update profile' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
