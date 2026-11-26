import { NextResponse } from 'next/server';
import { requireAdmin } from '@/utils/supabase/server';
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

    const { requestId, rejectionReason, reason } = body || {};
    if (!requestId || !isValidUuid(requestId)) {
      return NextResponse.json({ error: 'Valid requestId is required' }, { status: 400 });
    }

    const { adminSupabase } = auth;
    const { data: deletionReq, error: fetchError } = await adminSupabase
      .from('account_deletion_requests')
      .select('id, user_id, status')
      .eq('id', requestId)
      .maybeSingle();

    if (fetchError || !deletionReq) {
      return NextResponse.json({ error: 'Deletion request not found' }, { status: 404 });
    }
    if (deletionReq.status !== 'pending') {
      return NextResponse.json({ error: `Deletion request is already ${deletionReq.status}` }, { status: 409 });
    }

    const { data: updated, error: updateError } = await adminSupabase
      .from('account_deletion_requests')
      .update({
        status: 'rejected',
        updated_at: new Date().toISOString(),
      })
      .eq('id', requestId)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (updateError) {
      return NextResponse.json({ error: 'Failed to update request status' }, { status: 500 });
    }
    if (!updated) {
      return NextResponse.json({ error: 'Request was already processed' }, { status: 409 });
    }

    const notes = typeof (rejectionReason ?? reason) === 'string' ? (rejectionReason ?? reason).trim().slice(0, 500) : '';
    await adminSupabase.from('notifications').insert({
      user_id: deletionReq.user_id,
      type: 'AccountDeletionRejected',
      title: 'Account Deletion Request Rejected',
      message: notes
        ? `Your account deletion request was rejected. Reason: ${notes}`
        : 'Your account deletion request was rejected. Please contact support if you need assistance.',
    });

    return NextResponse.json({
      success: true,
      message: 'Account deletion request rejected successfully',
    });
  } catch (error) {
    console.error('Reject deletion error:', error);
    return NextResponse.json({ error: error.message || 'Failed to reject deletion request' }, { status: 500 });
  }
}
