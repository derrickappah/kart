import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { isTrustedMediaUrl } from '@/lib/r2';

const SAFE_OBJECT_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9/_\-.]{2,300}$/;

function isValidVerificationRef(val) {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 1024) return false;
  if (trimmed.includes('..') || trimmed.startsWith('javascript:') || trimmed.startsWith('data:')) {
    return false;
  }
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return isTrustedMediaUrl(trimmed);
  }
  return SAFE_OBJECT_KEY_RE.test(trimmed);
}

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(request, 'mutation', { userId: user.id });
    if (!rl.allowed) return rl.response;

    const body = await request.json().catch(() => ({}));
    const studentId = typeof body?.studentId === 'string' ? body.studentId.trim().slice(0, 100) : '';
    const studentIdImage = typeof body?.studentIdImage === 'string' ? body.studentIdImage.trim() : '';
    const rawFaceImage = body?.faceImage || body?.face_image;
    const faceImage = typeof rawFaceImage === 'string' ? rawFaceImage.trim() : null;

    if (!studentId || !studentIdImage) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    if (!isValidVerificationRef(studentIdImage) || (faceImage && !isValidVerificationRef(faceImage))) {
      return NextResponse.json({ error: 'Untrusted document URL' }, { status: 400 });
    }

    const adminSupabase = createServiceRoleClient();
    const { data: existingPending } = await adminSupabase
      .from('verification_requests')
      .select('id')
      .eq('user_id', user.id)
      .eq('status', 'Pending')
      .limit(1)
      .maybeSingle();

    if (existingPending) {
      return NextResponse.json(
        { error: 'You already have a pending verification request' },
        { status: 409 }
      );
    }

    // Create verification request
    const { error } = await supabase
      .from('verification_requests')
      .insert({
        user_id: user.id,
        student_id: studentId,
        student_id_image: studentIdImage,
        face_image: faceImage,
        status: 'Pending',
      });

    if (error) {
      console.error('Error creating verification request:', error);
      return NextResponse.json({ error: 'Failed to submit verification request' }, { status: 500 });
    }

    return NextResponse.json({ message: 'Verification request submitted successfully' });
  } catch (error) {
    console.error('Verification request error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
