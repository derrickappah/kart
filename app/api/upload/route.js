import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { isValidUuid } from '@/lib/pagination';
import {
  MAX_UPLOAD_BYTES,
  PRIVATE_BUCKETS,
  buildScopedObjectKey,
  createPresignedR2Url,
  isR2Configured,
  uploadObjectToR2,
  validateUploadRequest,
  verifyFileMagicBytes,
} from '@/lib/r2';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
  Deprecation: 'true',
  Link: '</api/uploads/presign>; rel="successor-version"',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: corsHeaders });
}

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);

    if (!userId) {
      return NextResponse.json(
        { error: 'Unauthorized: Please log in to upload files' },
        { status: 401, headers: corsHeaders }
      );
    }

    const rl = await enforceRateLimit(request, 'upload', { userId });
    if (!rl.allowed) return rl.response;

    let buffer = null;
    let bucket = 'products';
    let conversationId = null;
    let contentType = 'image/jpeg';

    const contentTypeHeader = request.headers.get('content-type') || '';

    if (contentTypeHeader.includes('application/json')) {
      let body;
      try {
        body = await request.json();
      } catch {
        return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400, headers: corsHeaders });
      }

      const { imageBase64, bucket: reqBucket, conversationId: reqConvId, filePath: legacyPath } = body || {};
      if (!imageBase64 || typeof imageBase64 !== 'string') {
        return NextResponse.json({ error: 'No image data provided' }, { status: 400, headers: corsHeaders });
      }

      if (reqBucket) bucket = reqBucket;
      if (reqConvId) conversationId = reqConvId;
      if (!conversationId && bucket === 'chat-attachments' && typeof legacyPath === 'string') {
        const candidate = legacyPath.split('/')[0];
        if (isValidUuid(candidate)) conversationId = candidate;
      }

      let rawBase64 = imageBase64;
      if (imageBase64.includes(',')) {
        const parts = imageBase64.split(',');
        const mimeMatch = parts[0].match(/:(.*?);/);
        if (mimeMatch) contentType = mimeMatch[1];
        rawBase64 = parts[1];
      }

      // Guard pre-decode Base64 size to prevent OOM
      if (rawBase64.length > Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 1024) {
        return NextResponse.json({ error: 'File exceeds maximum 5 MB upload limit' }, { status: 413, headers: corsHeaders });
      }
      buffer = Buffer.from(rawBase64, 'base64');
    } else {
      let formData;
      try {
        formData = await request.formData();
      } catch {
        return NextResponse.json({ error: 'Invalid multipart upload body' }, { status: 400, headers: corsHeaders });
      }

      const file = formData.get('file');
      const reqBucket = formData.get('bucket');
      const reqConvId = formData.get('conversationId');
      const reqPath = formData.get('filePath');
      const reqContentType = formData.get('contentType');

      if (!file || typeof file.arrayBuffer !== 'function') {
        return NextResponse.json({ error: 'No file provided' }, { status: 400, headers: corsHeaders });
      }

      if (reqBucket) bucket = String(reqBucket);
      if (reqConvId) conversationId = String(reqConvId);
      if (!conversationId && bucket === 'chat-attachments' && typeof reqPath === 'string') {
        const candidate = reqPath.split('/')[0];
        if (isValidUuid(candidate)) conversationId = candidate;
      }

      contentType = String(reqContentType || file.type || 'image/jpeg');
      if (file.size > MAX_UPLOAD_BYTES) {
        return NextResponse.json({ error: 'File exceeds maximum 5 MB upload limit' }, { status: 413, headers: corsHeaders });
      }

      const bytes = await file.arrayBuffer();
      buffer = Buffer.from(bytes);
    }

    const validation = validateUploadRequest({
      bucket,
      contentType,
      fileSize: buffer?.length || 0,
    });
    if (!validation.valid) {
      return NextResponse.json({ error: validation.error }, { status: 400, headers: corsHeaders });
    }

    if (!verifyFileMagicBytes(buffer, validation.mime)) {
      return NextResponse.json({ error: 'Uploaded file failed security inspection' }, { status: 400, headers: corsHeaders });
    }

    const serviceClient = createServiceRoleClient();
    if (bucket === 'chat-attachments') {
      if (!conversationId || !isValidUuid(conversationId)) {
        return NextResponse.json({ error: 'Valid conversationId is required for chat attachments' }, { status: 400, headers: corsHeaders });
      }
      const { data: conv } = await serviceClient
        .from('conversations')
        .select('participants')
        .eq('id', conversationId)
        .maybeSingle();
      if (!conv || !Array.isArray(conv.participants) || !conv.participants.includes(userId)) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: corsHeaders });
      }
    }

    // Always generate a server-controlled user-scoped key (prevents cross-user overwrite IDOR)
    const objectKey = buildScopedObjectKey({
      bucket,
      userId,
      conversationId,
      ext: validation.ext,
    });

    const isPrivate = PRIVATE_BUCKETS.has(bucket);

    if (isR2Configured()) {
      const cdnUrl = await uploadObjectToR2({
        objectKey,
        body: buffer,
        contentType: validation.mime,
      });

      const publicUrl = isPrivate
        ? createPresignedR2Url({ method: 'GET', objectKey, expiresInSeconds: 900 })
        : cdnUrl;

      return NextResponse.json(
        {
          success: true,
          publicUrl,
          filePath: objectKey,
          provider: 'r2',
          isPrivate,
        },
        { headers: corsHeaders }
      );
    }

    const { error: uploadError } = await serviceClient.storage
      .from(bucket)
      .upload(objectKey, buffer, {
        contentType: validation.mime,
        upsert: false,
        cacheControl: '31536000',
      });

    if (uploadError) {
      console.error('[Upload API] Storage upload error:', uploadError);
      return NextResponse.json({ error: 'Storage upload failed' }, { status: 500, headers: corsHeaders });
    }

    let publicUrl;
    if (isPrivate) {
      const { data: signedData } = await serviceClient.storage
        .from(bucket)
        .createSignedUrl(objectKey, 900);
      publicUrl = signedData?.signedUrl || objectKey;
    } else {
      const { data: pubData } = serviceClient.storage.from(bucket).getPublicUrl(objectKey);
      publicUrl = pubData?.publicUrl;
    }

    return NextResponse.json(
      {
        success: true,
        publicUrl,
        filePath: objectKey,
        provider: 'supabase',
        isPrivate,
      },
      { headers: corsHeaders }
    );
  } catch (error) {
    console.error('[Upload API] Unexpected error:', error);
    return NextResponse.json({ error: 'Internal server error during upload' }, { status: 500, headers: corsHeaders });
  }
}
