import { compressProductImage } from './imageUtils';
import { createClient } from './supabase/client';

function resolveApiEndpoint(path) {
  if (typeof window !== 'undefined' && window.location.origin) {
    const isLocalhostApp = window.location.origin.includes('localhost') && !window.location.origin.includes(':3000');
    const isCapacitorScheme =
      window.location.origin.startsWith('capacitor:') || window.location.origin.startsWith('ionic:');
    if (isLocalhostApp || isCapacitorScheme) {
      const appHost = (process.env.NEXT_PUBLIC_APP_URL || 'https://www.kart.cx').replace(/\/+$/, '');
      return `${appHost}${path}`;
    }
  }
  return path;
}

/**
 * Resiliently uploads a single image:
 * 1. Client-side hardware compression to lightweight JPEG (~80-150KB).
 * 2. Primary: Request short-lived presigned PUT URL (`POST /api/uploads/presign`) and PUT directly to Cloudflare R2.
 * 3. Secondary Fallback: Backward-compatible `/api/upload` endpoint.
 */
export async function uploadProductImage(file, userId, options = {}) {
  const { supabaseClient = null, bucket = 'products', conversationId = null } = options;
  const supabase = supabaseClient || createClient();

  const { dataUrl, blob, extension, contentType } = await compressProductImage(file);
  const mime = contentType || 'image/jpeg';
  const payloadBlob = blob || file;
  const fileSize = payloadBlob?.size || undefined;
  const fileName = `${userId || 'item'}-${Date.now()}-${Math.random().toString(36).substring(2, 9)}.${extension}`;

  const {
    data: { session },
  } = await supabase.auth.getSession();

  const authHeaders = {};
  if (session?.access_token) {
    authHeaders['Authorization'] = `Bearer ${session.access_token}`;
  }

  // Step 1: Presigned Direct-to-R2 PUT (bypasses Vercel 4.5MB limit and zero origin egress)
  if (payloadBlob) {
    try {
      const presignRes = await fetch(resolveApiEndpoint('/api/uploads/presign'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        credentials: 'include',
        body: JSON.stringify({
          bucket,
          contentType: mime,
          fileSize,
          filename: fileName,
          conversationId,
        }),
      });

      if (presignRes.ok) {
        const presignData = await presignRes.json();
        if (presignData?.uploadUrl && presignData?.objectKey) {
          const putRes = await fetch(presignData.uploadUrl, {
            method: 'PUT',
            headers: {
              'Content-Type': mime,
              ...(presignData.headers || {}),
            },
            body: payloadBlob,
          });

          if (putRes.ok) {
            return {
              publicUrl: presignData.publicUrl,
              filePath: presignData.objectKey,
            };
          }
        }
      }
    } catch (presignErr) {
      console.warn('[Upload] Presigned direct upload unavailable, falling back to /api/upload:', presignErr?.message);
    }
  }

  // Step 2: Backward-compatible /api/upload fallback
  if (dataUrl) {
    const response = await fetch(resolveApiEndpoint('/api/upload'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({
        imageBase64: dataUrl,
        bucket,
        filePath: fileName,
        conversationId,
      }),
      credentials: 'include',
    });

    if (response.ok) {
      const data = await response.json();
      if (data.success && data.publicUrl) {
        return {
          publicUrl: data.publicUrl,
          filePath: data.filePath || fileName,
        };
      }
    }

    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || `Upload failed with status ${response.status}`);
  }

  throw new Error('Upload failed: no compressed payload available.');
}

export async function uploadProductImages(files, userId, options = {}) {
  const { onProgress = null, bucket = 'products' } = options;

  if (!files || files.length === 0) {
    return { urls: [], paths: [] };
  }

  const uploadedUrls = [];
  const uploadedPaths = [];
  let completedCount = 0;
  const total = files.length;

  for (const file of files) {
    const result = await uploadProductImage(file, userId, { bucket });
    uploadedUrls.push(result.publicUrl);
    uploadedPaths.push(result.filePath);

    completedCount++;
    if (onProgress) {
      onProgress({
        completed: completedCount,
        total,
        percent: Math.round((completedCount / total) * 100),
      });
    }
  }

  return { urls: uploadedUrls, paths: uploadedPaths };
}
