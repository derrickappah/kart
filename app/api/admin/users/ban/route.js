import { NextResponse } from 'next/server';
import { requireAdmin } from '@/utils/supabase/server';
import { invalidateProductCaches, invalidateProfileCache } from '@/lib/cache';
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

    const rawIds = body.userIds || (body.userId ? [body.userId] : []);
    const ids = (Array.isArray(rawIds) ? rawIds : []).filter(isValidUuid).slice(0, 100);
    const banned = body.banned;

    if (ids.length === 0 || typeof banned !== 'boolean') {
      return NextResponse.json({ error: 'Missing valid userId(s) or banned boolean' }, { status: 400 });
    }

    const { adminSupabase } = auth;

    if (banned) {
      const { data: adminProfiles } = await adminSupabase
        .from('profiles')
        .select('id')
        .in('id', ids)
        .eq('is_admin', true);

      if (adminProfiles && adminProfiles.length > 0) {
        return NextResponse.json(
          { error: 'Cannot ban admin accounts. Remove admin role first.' },
          { status: 403 }
        );
      }
    }

    const { error } = await adminSupabase
      .from('profiles')
      .update({ banned, updated_at: new Date().toISOString() })
      .in('id', ids);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (banned) {
      const { data: sellerProds } = await adminSupabase
        .from('products')
        .select('id')
        .in('seller_id', ids)
        .eq('status', 'Active')
        .limit(500);

      if (sellerProds && sellerProds.length > 0) {
        const prodIds = sellerProds.map((p) => p.id);
        await adminSupabase
          .from('products')
          .update({ status: 'Banned', updated_at: new Date().toISOString() })
          .in('id', prodIds);
        await invalidateProductCaches(prodIds);
      }
    }

    await Promise.allSettled([
      ...ids.map((id) =>
        adminSupabase.auth.admin.updateUserById(id, {
          ban_duration: banned ? '876000h' : 'none',
        })
      ),
      ...ids.map((id) => invalidateProfileCache(id)),
    ]);

    return NextResponse.json({ success: true, count: ids.length });
  } catch (err) {
    console.error('[Admin Users Ban] Error:', err);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
