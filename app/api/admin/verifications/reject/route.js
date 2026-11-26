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

    const { verificationId, adminNotes } = body || {};
    if (!verificationId || !isValidUuid(verificationId)) {
      return NextResponse.json({ error: 'Valid Verification ID is required' }, { status: 400 });
    }

    const notes = typeof adminNotes === 'string' ? adminNotes.trim() : '';
    if (!notes) {
      return NextResponse.json({ error: 'Admin notes are required' }, { status: 400 });
    }

    const { adminSupabase } = auth;
    const { data: verification, error: verError } = await adminSupabase
      .from('verification_requests')
      .select('id, user_id, status')
      .eq('id', verificationId)
      .maybeSingle();

    if (verError || !verification) {
      return NextResponse.json({ error: 'Verification request not found' }, { status: 404 });
    }

    const { data: updatedVer, error: updateError } = await adminSupabase
      .from('verification_requests')
      .update({
        status: 'Rejected',
        admin_notes: notes.slice(0, 1000),
        updated_at: new Date().toISOString(),
      })
      .eq('id', verificationId)
      .eq('status', 'Pending')
      .select('id')
      .maybeSingle();

    if (updateError) {
      return NextResponse.json({ error: 'Failed to update verification request' }, { status: 500 });
    }
    if (!updatedVer) {
      return NextResponse.json({ error: `Verification request is already ${verification.status}` }, { status: 409 });
    }

    await adminSupabase
      .from('profiles')
      .update({
        verification_status: 'Rejected',
        updated_at: new Date().toISOString(),
      })
      .eq('id', verification.user_id);

    const { data: sellerProds } = await adminSupabase
      .from('products')
      .select('id')
      .eq('seller_id', verification.user_id)
      .limit(200);

    await Promise.allSettled([
      adminSupabase.from('notifications').insert({
        user_id: verification.user_id,
        type: 'VerificationRejected',
        title: 'Verification Rejected',
        message: `Your verification request was rejected. Reason: ${notes.slice(0, 500)}`,
      }),
      invalidateProfileCache(verification.user_id),
      invalidateProductCaches((sellerProds || []).map((p) => p.id)),
    ]);

    return NextResponse.json({ success: true, message: 'Verification rejected successfully' });
  } catch (error) {
    console.error('Error rejecting verification:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
