import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_UPLOAD_BYTES,
  validateUploadRequest,
  verifyFileMagicBytes,
  buildScopedObjectKey,
  createPresignedR2Url,
  buildCdnImageUrl,
  isTrustedMediaUrl,
} from '../lib/r2.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const CONV_ID = '22222222-2222-4222-8222-222222222222';

test('validateUploadRequest enforces bucket allowlists, MIME types, and 5 MB size cap', () => {
  assert.deepEqual(
    validateUploadRequest({ bucket: 'products', contentType: 'image/webp; charset=binary', fileSize: 1024 }),
    { valid: true, mime: 'image/webp', ext: 'webp', bucket: 'products' }
  );

  assert.equal(
    validateUploadRequest({ bucket: 'products', contentType: 'image/svg+xml', fileSize: 500 }).valid,
    false
  );
  assert.equal(
    validateUploadRequest({ bucket: 'unknown', contentType: 'image/jpeg', fileSize: 500 }).valid,
    false
  );
  assert.equal(
    validateUploadRequest({ bucket: 'products', contentType: 'image/jpeg', fileSize: MAX_UPLOAD_BYTES + 1 }).valid,
    false
  );
});

test('verifyFileMagicBytes rejects spoofed HTML/SVG/script payloads and accepts real headers', () => {
  const fakeJpg = Buffer.from('<svg onload=alert(1)>not a jpg</svg>', 'utf8');
  assert.equal(verifyFileMagicBytes(fakeJpg, 'image/jpeg'), false);

  const validJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  assert.equal(verifyFileMagicBytes(validJpg, 'image/jpeg'), true);

  const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(verifyFileMagicBytes(validPng, 'image/png'), true);
});

test('buildScopedObjectKey isolates paths by user and conversation', () => {
  const prodKey = buildScopedObjectKey({ bucket: 'products', userId: USER_ID, ext: 'webp' });
  assert.match(prodKey, new RegExp(`^products/${USER_ID}/\\d+_[0-9a-f-]+\\.webp$`));

  const chatKey = buildScopedObjectKey({ bucket: 'chat-attachments', userId: USER_ID, conversationId: CONV_ID, ext: 'mp4' });
  assert.match(chatKey, new RegExp(`^chat-attachments/${CONV_ID}/${USER_ID}/\\d+_[0-9a-f-]+\\.mp4$`));
});

test('createPresignedR2Url emits valid AWS SigV4 query parameters and rejects traversal', () => {
  const cfg = {
    configured: true,
    endpoint: 'https://acct123.r2.cloudflarestorage.com',
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'SECRETEXAMPLEKEY',
    bucketName: 'kart-media',
  };

  const putUrl = createPresignedR2Url({
    method: 'PUT',
    objectKey: `products/${USER_ID}/photo.webp`,
    expiresInSeconds: 300,
    contentType: 'image/webp',
    config: cfg,
  });

  const parsed = new URL(putUrl);
  assert.equal(parsed.origin, 'https://acct123.r2.cloudflarestorage.com');
  assert.equal(parsed.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
  assert.equal(parsed.searchParams.get('X-Amz-Expires'), '300');
  assert.equal(parsed.searchParams.get('X-Amz-SignedHeaders'), 'content-type;host');
  assert.match(parsed.searchParams.get('X-Amz-Signature') || '', /^[0-9a-f]{64}$/);

  assert.throws(() =>
    createPresignedR2Url({ method: 'GET', objectKey: '../secrets.txt', config: cfg })
  );
});

test('buildCdnImageUrl and isTrustedMediaUrl handle cdn.kart.cx transforms and block untrusted origins', () => {
  const cardUrl = buildCdnImageUrl('https://cdn.kart.cx/products/abc.jpg', 'card');
  const parsedCard = new URL(cardUrl);
  assert.equal(parsedCard.searchParams.get('width'), '480');
  assert.equal(parsedCard.searchParams.get('format'), 'webp');
  assert.equal(parsedCard.searchParams.get('quality'), '75');

  const detailUrl = buildCdnImageUrl('https://cdn.kart.cx/products/abc.jpg', 'detail');
  const parsedDetail = new URL(detailUrl);
  assert.equal(parsedDetail.searchParams.get('width'), '1200');

  assert.equal(isTrustedMediaUrl('https://cdn.kart.cx/products/a.webp'), true);
  assert.equal(isTrustedMediaUrl('https://pub-123.r2.dev/products/a.webp'), true);
  assert.equal(isTrustedMediaUrl('https://evil.example.com/payload.png'), false);
  assert.equal(isTrustedMediaUrl('http://cdn.kart.cx/products/a.webp'), false);
});
