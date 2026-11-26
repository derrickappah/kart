import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { isValidUuid } from '@/lib/pagination';
import { createPresignedR2Url, isR2Configured } from '@/lib/r2';

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(request, 'mutation', { userId });
    if (!rl.allowed) return rl.response;

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { bucket, objectKey, ttlSeconds = 300 } = body || {};
    if (!['verifications', 'chat-attachments'].includes(bucket)) {
      return NextResponse.json({ error: 'Signing only applies to private buckets' }, { status: 400 });
    }

    if (!objectKey || typeof objectKey !== 'string' || objectKey.includes('..') || objectKey.startsWith('/')) {
      return NextResponse.json({ error: 'Invalid objectKey' }, { status: 400 });
    }

    const adminSupabase = createServiceRoleClient();
    const { data: profile } = await adminSupabase
      .from('profiles')
      .select('is_admin')
      .eq('id', userId)
      .maybeSingle();
    const isAdmin = Boolean(profile?.is_admin);

    if (bucket === 'verifications') {
      const belongsToUser =
        objectKey.startsWith(`${userId}/`) || objectKey.startsWith(`verifications/${userId}/`);
      if (!isAdmin && !belongsToUser) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
    } else if (bucket === 'chat-attachments') {
      const segments = objectKey.split('/').filter(Boolean);
      const convId = segments[0] === 'chat-attachments' ? segments[1] : segments[0];
      if (!isAdmin) {
        if (!isValidUuid(convId)) {
          return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }
        const { data: conv } = await adminSupabase
          .from('conversations')
          .select('participants')
          .eq('id', convId)
          .maybeSingle();
        if (!conv || !Array.isArray(conv.participants) || !conv.participants.includes(userId)) {
          return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }
      }
    }

    const safeTtl = Math.max(60, Math.min(3600, parseInt(ttlSeconds, 10) || 300));

    if (isR2Configured() && (objectKey.startsWith('verifications/') || objectKey.startsWith('chat-attachments/'))) {
      const signedUrl = createPresignedR2Url({
        method: 'GET',
        objectKey,
        expiresInSeconds: safeTtl,
      });
      return NextResponse.json(
        { signedUrl, expiresIn: safeTtl, provider: 'r2' },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const { data, error } = await adminSupabase.storage
      .from(bucket)
      .createSignedUrl(objectKey, safeTtl);

    if (error || !data?.signedUrl) {
      return NextResponse.json({ error: error?.message || 'Failed to sign URL' }, { status: 404 });
    }

    return NextResponse.json(
      { signedUrl: data.signedUrl, expiresIn: safeTtl, provider: 'supabase' },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('[API /media/sign] Error:', err?.message || err);
    return NextResponse.json({ error: 'Failed to sign media URL' }, { status: 500 });
  }
}
