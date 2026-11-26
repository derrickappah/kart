import { NextResponse } from 'next/server';
import { requireAdmin } from '@/utils/supabase/server';
import { getOrSet, invalidatePlatformSettingsCache } from '@/lib/cache';

const NUMERIC_NON_NEGATIVE_KEYS = new Set([
  'transaction_fee_percent',
  'transaction_fee_fixed',
  'withdrawal_fee_flat',
  'min_withdrawal_amount',
  'min_deposit_amount',
  'marketplace_service_fee',
  'promo_daily_price',
  'promo_weekly_price',
  'promo_featured_price',
  'referral_reward_amount',
  'max_listing_price',
]);

export async function GET(request) {
  try {
    const auth = await requireAdmin(request);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const settingsData = await getOrSet(
      'settings:platform',
      async () => {
        const { data: settings, error } = await auth.adminSupabase
          .from('platform_settings')
          .select('*')
          .order('category')
          .limit(200);

        if (error) throw error;

        const grouped = {};
        for (const s of settings || []) {
          if (!grouped[s.category]) grouped[s.category] = [];
          grouped[s.category].push(s);
        }

        return { settings: settings || [], grouped };
      },
      300,
      { staticSafe: false }
    );

    return NextResponse.json(settingsData, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[Settings API] Unexpected error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}

export async function PUT(request) {
  try {
    const auth = await requireAdmin(request);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { updates } = body || {};
    if (!updates || !Array.isArray(updates) || updates.length === 0 || updates.length > 50) {
      return NextResponse.json({ error: 'Updates must be a non-empty array (max 50)' }, { status: 400 });
    }

    for (const u of updates) {
      if (!u?.key || typeof u.key !== 'string') {
        return NextResponse.json({ error: 'Every update must include a valid key' }, { status: 400 });
      }
      if (NUMERIC_NON_NEGATIVE_KEYS.has(u.key)) {
        const num = Number(u.value);
        if (!Number.isFinite(num) || num < 0) {
          return NextResponse.json({ error: `Invalid numeric value for ${u.key}` }, { status: 400 });
        }
      }
    }

    const nowIso = new Date().toISOString();
    const results = [];
    const errors = [];

    const settled = await Promise.all(
      updates.map((u) =>
        auth.adminSupabase
          .from('platform_settings')
          .update({
            value: u.value,
            updated_at: nowIso,
            updated_by: auth.user.id,
          })
          .eq('key', u.key)
          .select()
          .single()
      )
    );

    settled.forEach((res, idx) => {
      const key = updates[idx].key;
      if (res.error) errors.push({ key, error: res.error.message });
      else if (res.data) results.push(res.data);
    });

    if (errors.length > 0 && results.length === 0) {
      return NextResponse.json({ error: 'All updates failed', errors }, { status: 500 });
    }

    await invalidatePlatformSettingsCache();

    return NextResponse.json({
      success: true,
      updated: results,
      errors: errors.length > 0 ? errors : undefined,
    });
  } catch (error) {
    console.error('[Settings API] Unexpected error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
