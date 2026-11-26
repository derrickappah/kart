import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { isValidUuid } from '@/lib/pagination';
import {
  PRIVATE_BUCKETS,
  buildScopedObjectKey,
  createPresignedR2Url,
  getPublicCdnUrl,
  isR2Configured,
  validateUploadRequest,
} from '@/lib/r2';

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(request, 'upload', { userId });
    if (!rl.allowed) return rl.response;

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { bucket = 'products', contentType, fileSize, conversationId = null } = body || {};
    const validation = validateUploadRequest({ bucket, contentType, fileSize });
    if (!validation.valid) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    if (bucket === 'chat-attachments') {
      if (!conversationId || !isValidUuid(conversationId)) {
        return NextResponse.json({ error: 'Valid conversationId is required for chat attachments' }, { status: 400 });
      }
      const adminSupabase = createServiceRoleClient();
      const { data: conv } = await adminSupabase
        .from('conversations')
        .select('participants')
        .eq('id', conversationId)
        .maybeSingle();
      if (!conv || !Array.isArray(conv.participants) || !conv.participants.includes(userId)) {
        return NextResponse.json({ error: 'Forbidden for this conversation' }, { status: 403 });
      }
    }

    const objectKey = buildScopedObjectKey({
      bucket,
      userId,
      conversationId,
      ext: validation.ext,
    });

    if (isR2Configured()) {
      const expiresIn = 300;
      const uploadUrl = createPresignedR2Url({
        method: 'PUT',
        objectKey,
        expiresInSeconds: expiresIn,
        contentType: validation.mime,
      });

      const isPrivate = PRIVATE_BUCKETS.has(bucket);
      const publicUrl = isPrivate
        ? createPresignedR2Url({ method: 'GET', objectKey, expiresInSeconds: 900 })
        : getPublicCdnUrl(objectKey);

      return NextResponse.json(
        {
          provider: 'r2',
          uploadUrl,
          method: 'PUT',
          objectKey,
          publicUrl,
          isPrivate,
          expiresIn,
          headers: {
            'Content-Type': validation.mime,
          },
        },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    // Fallback: Supabase Storage signed upload URL when R2 env vars are not yet provisioned
    const adminSupabase = createServiceRoleClient();
    const { data: signed, error: signErr } = await adminSupabase.storage
      .from(bucket)
      .createSignedUploadUrl(objectKey);

    if (signErr || !signed?.signedUrl) {
      return NextResponse.json(
        { error: signErr?.message || 'Failed to generate upload URL' },
        { status: 500 }
      );
    }

    const isPrivate = PRIVATE_BUCKETS.has(bucket);
    let publicUrl;
    if (isPrivate) {
      const { data: readSign } = await adminSupabase.storage
        .from(bucket)
        .createSignedUrl(objectKey, 900);
      publicUrl = readSign?.signedUrl || objectKey;
    } else {
      const { data: pub } = adminSupabase.storage.from(bucket).getPublicUrl(objectKey);
      publicUrl = pub?.publicUrl;
    }

    return NextResponse.json(
      {
        provider: 'supabase',
        uploadUrl: signed.signedUrl,
        method: 'PUT',
        token: signed.token,
        objectKey,
        publicUrl,
        isPrivate,
        expiresIn: 7200,
        headers: {
          'Content-Type': validation.mime,
        },
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('[API /uploads/presign] Error:', err?.message || err);
    return NextResponse.json({ error: 'Failed to create presigned upload URL' }, { status: 500 });
  }
}
