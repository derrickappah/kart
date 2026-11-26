import { requireAdmin } from '@/utils/supabase/server';
import { isValidUuid } from '@/lib/pagination';
import { invalidateProfileCache } from '@/lib/cache';
import { NextResponse } from 'next/server';

/**
 * POST /api/admin/users/role
 * Body: { userId, isAdmin }
 * Promotes or revokes admin role for a user. Requires server-verified admin session.
 */
export async function POST(request) {
  const admin = await requireAdmin(request);
  if (!admin.ok) {
    return NextResponse.json({ error: admin.error }, { status: admin.status });
  }
  const { user, adminSupabase } = admin;

  const body = await request.json().catch(() => ({}));
  const { userId, isAdmin } = body;

  if (!isValidUuid(userId) || typeof isAdmin !== 'boolean') {
    return NextResponse.json({ error: 'Missing valid userId or isAdmin boolean' }, { status: 400 });
  }

  // Prevent admin from revoking their own admin access
  if (userId === user.id && !isAdmin) {
    return NextResponse.json(
      { error: 'You cannot revoke your own administrative privileges.' },
      { status: 400 }
    );
  }

  const { data: updated, error } = await adminSupabase
    .from('profiles')
    .update({ is_admin: isAdmin, updated_at: new Date().toISOString() })
    .eq('id', userId)
    .select('id')
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: 'Failed to update user role' }, { status: 500 });
  }
  if (!updated) {
    return NextResponse.json({ error: 'User not found' }, { status: 404 });
  }

  await invalidateProfileCache(userId).catch(() => {});

  return NextResponse.json({ success: true, userId, isAdmin });
}