import crypto from 'crypto';

export const ALLOWED_BUCKETS = new Set(['products', 'profiles', 'chat-attachments', 'verifications']);
export const PRIVATE_BUCKETS = new Set(['verifications', 'chat-attachments']);
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

const IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/avif']);
const CHAT_MIMES = new Set([
  ...IMAGE_MIMES,
  'audio/webm',
  'audio/ogg',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/aac',
  'audio/wav',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'application/pdf',
]);

const BUCKET_MIME_ALLOWLIST = {
  products: IMAGE_MIMES,
  profiles: IMAGE_MIMES,
  verifications: new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/heic', 'image/heif']),
  'chat-attachments': CHAT_MIMES,
};

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/avif': 'avif',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'application/pdf': 'pdf',
};

const TRUSTED_MEDIA_HOSTS = new Set([
  'cdn.kart.cx',
  'www.kart.cx',
  'kart.cx',
  'ldenazbzeidskjbqjxwe.supabase.co',
  'lh3.googleusercontent.com',
  'api.dicebear.com',
  'images.unsplash.com',
]);

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function encodeRfc3986(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function encodeObjectPath(objectKey) {
  return objectKey
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeRfc3986(seg))
    .join('/');
}

export function getR2Config() {
  const accountId = process.env.R2_ACCOUNT_ID || '';
  const accessKeyId = process.env.R2_ACCESS_KEY_ID || '';
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY || '';
  const bucketName = process.env.R2_BUCKET_NAME || 'kart-media';
  const endpoint = process.env.R2_ENDPOINT || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');
  const cdnBaseUrl = (process.env.NEXT_PUBLIC_CDN_URL || process.env.R2_PUBLIC_BASE_URL || 'https://cdn.kart.cx').replace(/\/+$/, '');
  const privateCdnBaseUrl = (process.env.R2_PRIVATE_BASE_URL || endpoint).replace(/\/+$/, '');

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    endpoint: endpoint.replace(/\/+$/, ''),
    cdnBaseUrl,
    privateCdnBaseUrl,
    configured: Boolean(endpoint && accessKeyId && secretAccessKey && bucketName),
  };
}

export function isR2Configured() {
  return getR2Config().configured;
}

export function normalizeMimeType(mime) {
  if (!mime || typeof mime !== 'string') return '';
  return mime.split(';')[0].trim().toLowerCase();
}

export function validateUploadRequest({ bucket, contentType, fileSize }) {
  if (!ALLOWED_BUCKETS.has(bucket)) {
    return { valid: false, error: 'Invalid storage bucket' };
  }

  const mime = normalizeMimeType(contentType);
  const allowedMimes = BUCKET_MIME_ALLOWLIST[bucket];
  if (!mime || !allowedMimes?.has(mime)) {
    return { valid: false, error: `Unsupported media type (${mime || 'unknown'}) for bucket ${bucket}` };
  }

  if (fileSize !== undefined && fileSize !== null) {
    const bytes = Number(fileSize);
    if (!Number.isFinite(bytes) || bytes <= 0) {
      return { valid: false, error: 'File size must be a positive integer' };
    }
    if (bytes > MAX_UPLOAD_BYTES) {
      return { valid: false, error: 'File exceeds maximum 5 MB upload limit' };
    }
  }

  const ext = MIME_TO_EXT[mime] || 'bin';
  return { valid: true, mime, ext, bucket };
}

/**
 * Lightweight magic-byte check to reject disguised HTML/SVG/JS uploads.
 */
export function verifyFileMagicBytes(buffer, declaredMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  const mime = normalizeMimeType(declaredMime);
  const headText = buffer.subarray(0, Math.min(256, buffer.length)).toString('utf8').trimStart().toLowerCase();
  if (headText.startsWith('<svg') || headText.startsWith('<!doctype') || headText.startsWith('<html') || headText.startsWith('<script')) {
    return false;
  }

  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mime === 'image/png') {
    return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  }
  if (mime === 'image/webp') {
    return buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  if (mime === 'application/pdf') {
    return buffer.subarray(0, 4).toString('ascii') === '%PDF';
  }
  return true;
}

export function buildScopedObjectKey({ bucket, userId, conversationId = null, ext = 'jpg' }) {
  const safeExt = /^[a-z0-9]{1,8}$/i.test(ext) ? ext.toLowerCase() : 'bin';
  const id = crypto.randomUUID();
  const ts = Date.now();
  if (bucket === 'chat-attachments' && conversationId) {
    return `chat-attachments/${conversationId}/${userId}/${ts}_${id}.${safeExt}`;
  }
  return `${bucket}/${userId}/${ts}_${id}.${safeExt}`;
}

/**
 * Generates an AWS Signature V4 presigned URL for Cloudflare R2 (PUT or GET).
 */
export function createPresignedR2Url({
  method = 'PUT',
  objectKey,
  expiresInSeconds = 300,
  contentType = null,
  config = null,
}) {
  const cfg = config || getR2Config();
  if (!cfg.configured) {
    throw new Error('Cloudflare R2 is not configured');
  }

  const upperMethod = method.toUpperCase();
  const safeExpires = Math.max(30, Math.min(3600, Math.floor(expiresInSeconds)));
  const cleanKey = String(objectKey || '').replace(/^\/+/, '');
  if (!cleanKey || cleanKey.includes('..')) {
    throw new Error('Invalid object key');
  }

  const endpointUrl = new URL(cfg.endpoint);
  const host = endpointUrl.host;
  const region = 'auto';
  const service = 's3';
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;

  const signedHeadersList = ['host'];
  const canonicalHeaderLines = [`host:${host}`];
  if (upperMethod === 'PUT' && contentType) {
    canonicalHeaderLines.unshift(`content-type:${contentType}`);
    signedHeadersList.unshift('content-type');
  }

  const signedHeaders = signedHeadersList.join(';');
  const queryParams = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${cfg.accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(safeExpires),
    'X-Amz-SignedHeaders': signedHeaders,
  });

  const sortedQuery = [...queryParams.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join('&');

  const canonicalUri = `/${encodeRfc3986(cfg.bucketName)}/${encodeObjectPath(cleanKey)}`;
  const canonicalHeaders = canonicalHeaderLines.join('\n') + '\n';
  const canonicalRequest = [
    upperMethod,
    canonicalUri,
    sortedQuery,
    canonicalHeaders,
    signedHeaders,
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return `${cfg.endpoint}${canonicalUri}?${sortedQuery}&X-Amz-Signature=${signature}`;
}

export async function uploadObjectToR2({ objectKey, body, contentType, cacheControl = 'public, max-age=31536000, immutable' }) {
  const url = createPresignedR2Url({
    method: 'PUT',
    objectKey,
    expiresInSeconds: 120,
    contentType,
  });

  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
    },
    body,
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`R2 upload failed (${res.status}): ${text.slice(0, 200)}`);
  }

  return getPublicCdnUrl(objectKey);
}

export function getPublicCdnUrl(objectKey) {
  const cfg = getR2Config();
  const cleanKey = String(objectKey || '').replace(/^\/+/, '');
  return `${cfg.cdnBaseUrl}/${cleanKey}`;
}

/**
 * Formats an R2/CDN URL with Cloudflare Image Resizing query params
 * (`width=480&format=webp&quality=75` for feed cards, `width=1200` for detail).
 */
export function buildCdnImageUrl(rawUrl, variant = 'card') {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  if (rawUrl.startsWith('/') || rawUrl.startsWith('data:')) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname !== 'cdn.kart.cx') {
      return rawUrl;
    }
    const opts = typeof variant === 'object'
      ? variant
      : variant === 'detail'
        ? { width: 1200, format: 'webp', quality: 82 }
        : variant === 'avatar'
          ? { width: 256, format: 'webp', quality: 78 }
          : { width: 480, format: 'webp', quality: 75 };

    if (opts.width) parsed.searchParams.set('width', String(opts.width));
    if (opts.format) parsed.searchParams.set('format', String(opts.format));
    if (opts.quality) parsed.searchParams.set('quality', String(opts.quality));
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function isTrustedMediaUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (TRUSTED_MEDIA_HOSTS.has(parsed.hostname)) return true;
    return parsed.hostname.endsWith('.r2.dev') || parsed.hostname.endsWith('.r2.cloudflarestorage.com');
  } catch {
    return false;
  }
}
