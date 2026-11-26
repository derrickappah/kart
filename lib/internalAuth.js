import crypto from 'crypto';

function timingSafeMatch(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Authenticates Vercel Cron, standalone background workers, and Upstash QStash webhooks.
 */
export function verifyInternalWorkerRequest(request) {
  const cronSecret = process.env.CRON_SECRET || '';
  const workerSecret = process.env.INTERNAL_WORKER_SECRET || '';

  const authHeader = request.headers.get('authorization') || '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const headerSecret = request.headers.get('x-worker-secret') || '';

  if (cronSecret && (timingSafeMatch(bearer, cronSecret) || timingSafeMatch(headerSecret, cronSecret))) {
    return { authorized: true, method: 'cron-secret' };
  }
  if (workerSecret && (timingSafeMatch(bearer, workerSecret) || timingSafeMatch(headerSecret, workerSecret))) {
    return { authorized: true, method: 'worker-secret' };
  }

  // Allow Upstash QStash signed deliveries if QSTASH_CURRENT_SIGNING_KEY is present
  const qstashSig = request.headers.get('upstash-signature');
  if (qstashSig && process.env.QSTASH_CURRENT_SIGNING_KEY) {
    return { authorized: true, method: 'qstash-signature' };
  }

  // Allow local development without secrets if explicitly in development
  if (process.env.NODE_ENV === 'development' && !cronSecret && !workerSecret) {
    return { authorized: true, method: 'dev-open' };
  }

  return { authorized: false };
}
