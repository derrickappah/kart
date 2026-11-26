import { NextResponse } from 'next/server';
import { requireAdmin } from '@/utils/supabase/server';
import { getOrSet, invalidateSubscriptionCaches } from '@/lib/cache';
import { isValidUuid } from '@/lib/pagination';

export async function GET(request) {
  try {
    const auth = await requireAdmin(request);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const plans = await getOrSet(
      'plans:subscription',
      async () => {
        const { data, error } = await auth.adminSupabase
          .from('subscription_plans')
          .select('*')
          .order('price', { ascending: true })
          .limit(50);

        if (error) throw error;
        return data || [];
      },
      300,
      { staticSafe: false }
    );

    return NextResponse.json({ plans }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[Plans API] Unexpected error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}

export async function POST(request) {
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

    const { name, price, duration_months, features } = body || {};
    const parsedPrice = parseFloat(price);
    const parsedMonths = parseInt(duration_months, 10);

    if (typeof name !== 'string' || !name.trim() || !Number.isFinite(parsedPrice) || parsedPrice < 0 || !Number.isInteger(parsedMonths) || parsedMonths < 1) {
      return NextResponse.json({ error: 'Valid name, non-negative finite price, and duration_months >= 1 are required' }, { status: 400 });
    }

    const { data: plan, error } = await auth.adminSupabase
      .from('subscription_plans')
      .insert({
        name: name.trim().slice(0, 100),
        price: parsedPrice,
        duration_months: parsedMonths,
        features: Array.isArray(features) ? features.slice(0, 30) : [],
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: 'Failed to create plan' }, { status: 500 });
    }

    await invalidateSubscriptionCaches();
    return NextResponse.json({ success: true, plan });
  } catch (error) {
    console.error('[Plans API] Unexpected error:', error);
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

    const { id, name, price, duration_months, features } = body || {};
    if (!id || !isValidUuid(id)) {
      return NextResponse.json({ error: 'Valid plan ID is required' }, { status: 400 });
    }

    const updateData = {};
    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return NextResponse.json({ error: 'Invalid plan name' }, { status: 400 });
      }
      updateData.name = name.trim().slice(0, 100);
    }
    if (price !== undefined) {
      const parsedPrice = parseFloat(price);
      if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
        return NextResponse.json({ error: 'Invalid price' }, { status: 400 });
      }
      updateData.price = parsedPrice;
    }
    if (duration_months !== undefined) {
      const parsedMonths = parseInt(duration_months, 10);
      if (!Number.isInteger(parsedMonths) || parsedMonths < 1) {
        return NextResponse.json({ error: 'Invalid duration_months' }, { status: 400 });
      }
      updateData.duration_months = parsedMonths;
    }
    if (features !== undefined) {
      updateData.features = Array.isArray(features) ? features.slice(0, 30) : [];
    }

    const { data: plan, error } = await auth.adminSupabase
      .from('subscription_plans')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: 'Failed to update plan' }, { status: 500 });
    }

    await invalidateSubscriptionCaches();
    return NextResponse.json({ success: true, plan });
  } catch (error) {
    console.error('[Plans API] Unexpected error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const auth = await requireAdmin(request);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id || !isValidUuid(id)) {
      return NextResponse.json({ error: 'Valid plan ID is required' }, { status: 400 });
    }

    const { data: activeSubs } = await auth.adminSupabase
      .from('subscriptions')
      .select('id')
      .eq('plan_id', id)
      .in('status', ['Active', 'Pending'])
      .limit(1);

    if (activeSubs && activeSubs.length > 0) {
      return NextResponse.json(
        { error: 'Cannot delete plan with active or pending subscriptions.' },
        { status: 409 }
      );
    }

    const { error } = await auth.adminSupabase.from('subscription_plans').delete().eq('id', id);
    if (error) {
      return NextResponse.json({ error: 'Failed to delete plan' }, { status: 500 });
    }

    await invalidateSubscriptionCaches();
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[Plans API] Unexpected error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
