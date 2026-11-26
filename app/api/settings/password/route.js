import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
    }

    const rl = await enforceRateLimit(request, 'auth', { userId: user.id });
    if (!rl.allowed) return rl.response;

    const body = await request.json().catch(() => ({}));
    const { currentPassword, newPassword } = body;

    if (!currentPassword || !newPassword || typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
      return NextResponse.json(
        { error: 'Current password and new password are required' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (newPassword.length < 6 || newPassword.length > 128) {
      return NextResponse.json(
        { error: 'Password must be between 6 and 128 characters' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // Verify current password by attempting to sign in
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: user.email,
      password: currentPassword,
    });

    if (signInError) {
      return NextResponse.json(
        { error: 'Incorrect current password' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // Update password using Supabase Auth
    const { error: updateError } = await supabase.auth.updateUser({
      password: newPassword,
    });

    if (updateError) {
      console.error('Error updating password:', updateError);
      return NextResponse.json(
        { error: updateError.message || 'Failed to update password' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Password updated successfully',
    }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error('Password update error:', error);
    return NextResponse.json(
      { error: 'Failed to update password' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
