import { NextResponse } from 'next/server';
import { requireAdmin } from '@/utils/supabase/server';
import { invalidateProductCaches } from '@/lib/cache';
import { isValidUuid } from '@/lib/pagination';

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

    const rawIds = body.productIds || (body.productId ? [body.productId] : []);
    const ids = (Array.isArray(rawIds) ? rawIds : []).filter(isValidUuid).slice(0, 100);
    const status = body.status;

    if (ids.length === 0 || !status) {
      return NextResponse.json({ error: 'Missing valid product ID(s) or status' }, { status: 400 });
    }

    const allowedStatuses = ['Active', 'Pending', 'Banned'];
    if (!allowedStatuses.includes(status)) {
      return NextResponse.json({ error: 'Invalid status value' }, { status: 400 });
    }

    const { error } = await auth.adminSupabase
      .from('products')
      .update({ status, updated_at: new Date().toISOString() })
      .in('id', ids);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    await invalidateProductCaches(ids);
    return NextResponse.json({ success: true, count: ids.length });
  } catch (err) {
    console.error('[Admin Products Update] Error:', err);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}

export async function DELETE(request) {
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

    const rawIds = body.productIds || (body.productId ? [body.productId] : []);
    const ids = (Array.isArray(rawIds) ? rawIds : []).filter(isValidUuid).slice(0, 100);

    if (ids.length === 0) {
      return NextResponse.json({ error: 'Missing valid product ID(s)' }, { status: 400 });
    }

    const { error } = await auth.adminSupabase.from('products').delete().in('id', ids);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    await invalidateProductCaches(ids);
    return NextResponse.json({ success: true, count: ids.length });
  } catch (err) {
    console.error('[Admin Products Delete] Error:', err);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
