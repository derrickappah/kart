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

    const { requestId } = body || {};
    if (!requestId || !isValidUuid(requestId)) {
      return NextResponse.json({ error: 'Valid requestId is required' }, { status: 400 });
    }

    const { adminSupabase } = auth;
    const { data: delReq, error: reqErr } = await adminSupabase
      .from('account_deletion_requests')
      .select('id, user_id, status')
      .eq('id', requestId)
      .maybeSingle();

    if (reqErr || !delReq) {
      return NextResponse.json({ error: 'Deletion request not found' }, { status: 404 });
    }
    if (delReq.status !== 'pending') {
      return NextResponse.json({ error: `Request is already ${delReq.status}` }, { status: 409 });
    }

    const targetUserId = delReq.user_id;
    const { data: targetProfile } = await adminSupabase
      .from('profiles')
      .select('is_admin')
      .eq('id', targetUserId)
      .maybeSingle();

    if (targetProfile?.is_admin) {
      return NextResponse.json({ error: 'Cannot deactivate an admin account' }, { status: 403 });
    }

    const { data: updatedReq, error: updateError } = await adminSupabase
      .from('account_deletion_requests')
      .update({
        status: 'approved',
        updated_at: new Date().toISOString(),
      })
      .eq('id', requestId)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (updateError) {
      return NextResponse.json({ error: 'Failed to update request status' }, { status: 500 });
    }
    if (!updatedReq) {
      return NextResponse.json({ error: 'Request was already processed' }, { status: 409 });
    }

    const { error: profileError } = await adminSupabase
      .from('profiles')
      .update({
        banned: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', targetUserId);

    if (profileError) {
      return NextResponse.json({ error: 'Failed to deactivate user profile' }, { status: 500 });
    }

    const { data: userProducts } = await adminSupabase
      .from('products')
      .select('id')
      .eq('seller_id', targetUserId)
      .limit(500);

    if (userProducts && userProducts.length > 0) {
      await adminSupabase
        .from('products')
        .update({ status: 'Banned', updated_at: new Date().toISOString() })
        .eq('seller_id', targetUserId);
      await invalidateProductCaches(userProducts.map((p) => p.id));
    }

    await Promise.allSettled([
      adminSupabase.auth.admin.updateUserById(targetUserId, { ban_duration: '876000h' }),
      invalidateProfileCache(targetUserId),
    ]);

    return NextResponse.json({
      success: true,
      message: 'Account marked as inactive/deleted and login access disabled.',
    });
  } catch (error) {
    console.error('Approve deletion error:', error);
    return NextResponse.json({ error: error.message || 'Failed to process deletion approval' }, { status: 500 });
  }
}
