/**
 * Hardened Moolre SMS Client:
 * - Sends payloads strictly via POST JSON body (never leaks OTPs in GET URL query logs)
 * - Enforces 8s AbortSignal timeout and avoids logging sensitive SMS contents
 */
import { getPhoneDigits } from '../utils/phoneUtils.js';

export function normalizePhoneNumber(phone) {
  if (!phone) return '';
  return getPhoneDigits(phone);
}

export async function sendMoolreSMS({ recipient, message, senderId }) {
  const apiKey =
    process.env.MOOLRE_VAS_KEY ||
    process.env.MOOLRE_API_KEY ||
    process.env.MOOLRE_VASKEY ||
    process.env.MOOLRE_KEY;

  const defaultSender = process.env.MOOLRE_SENDER_ID || process.env.MOOLRE_SENDER || 'Kart';
  const sender = (senderId || defaultSender).slice(0, 11);
  const cleanedRecipient = normalizePhoneNumber(recipient);

  if (!cleanedRecipient) {
    throw new Error('Invalid or missing recipient phone number');
  }
  if (!message) {
    throw new Error('Message body is required');
  }

  if (!apiKey) {
    if (process.env.NODE_ENV === 'development') {
      return {
        success: true,
        simulated: true,
        message: 'SMS simulated in development mode (MOOLRE_VAS_KEY not configured)',
      };
    }
    throw new Error('SMS gateway is not configured on the server.');
  }

  const response = await fetch('https://api.moolre.com/open/sms/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-VASKEY': apiKey.trim(),
    },
    body: JSON.stringify({
      type: 1,
      senderid: sender,
      recipient: cleanedRecipient,
      message,
    }),
    signal: AbortSignal.timeout(8000),
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(data?.message || `SMS gateway error (HTTP ${response.status})`);
  }

  if (data && data.status !== 1) {
    throw new Error(data.message || `SMS gateway error code: ${data.code || 'UNKNOWN'}`);
  }

  return {
    success: true,
    data,
  };
}

const GHANA_CARD_PIN_RE = /^GHA-\d{9}-\d$/;
const KYC_REFERENCE_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const DATA_IMAGE_PREFIX_RE = /^data:image\/(png|jpeg|jpg|webp);base64,/i;
const MAX_KYC_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB

export function normalizeGhanaCardPin(pin) {
  if (typeof pin !== 'string') return '';
  return pin.trim().toUpperCase().replace(/\s+/g, '');
}

export function isValidGhanaCardPin(pin) {
  return GHANA_CARD_PIN_RE.test(normalizeGhanaCardPin(pin));
}

export function isValidKycReference(ref) {
  return typeof ref === 'string' && KYC_REFERENCE_RE.test(ref.trim());
}

export function validateKycImage(image) {
  if (typeof image !== 'string' || !image.trim()) {
    return { valid: false, error: 'A live selfie image is required.' };
  }
  const trimmed = image.trim();
  let rawBase64 = trimmed;
  if (trimmed.startsWith('data:')) {
    if (!DATA_IMAGE_PREFIX_RE.test(trimmed)) {
      return { valid: false, error: 'Selfie must be a PNG, JPEG, or WEBP image.' };
    }
    rawBase64 = trimmed.replace(DATA_IMAGE_PREFIX_RE, '');
  }
  // Estimate decoded byte length from base64 string
  const padding = rawBase64.endsWith('==') ? 2 : rawBase64.endsWith('=') ? 1 : 0;
  const approxBytes = Math.floor((rawBase64.length * 3) / 4) - padding;
  if (approxBytes <= 0) {
    return { valid: false, error: 'Selfie image data is empty or invalid.' };
  }
  if (approxBytes > MAX_KYC_IMAGE_BYTES) {
    return { valid: false, error: 'Selfie image must be at most 5MB.' };
  }
  return { valid: true };
}

/**
 * Verify a Ghana Card holder's selfie against the NIA via Moolre KYC API.
 * Endpoint: POST https://api.moolre.com/open/kyc/verify
 */
export async function verifyGhanaCard({
  pinNumber,
  image,
  reference,
  includePhoto = false,
  sandboxStatus,
}) {
  const normalizedPin = normalizeGhanaCardPin(pinNumber);
  if (!isValidGhanaCardPin(normalizedPin)) {
    return {
      verified: false,
      status: 'invalid_request',
      code: 'AKYC02',
      niaCode: null,
      charged: false,
      verificationId: null,
      reference: reference || '',
      person: null,
      balance: null,
      requestId: null,
      httpStatus: 400,
      message: 'Ghana Card number must follow the format GHA-XXXXXXXXX-X.',
    };
  }

  const trimmedRef = typeof reference === 'string' ? reference.trim() : '';
  if (!isValidKycReference(trimmedRef)) {
    return {
      verified: false,
      status: 'invalid_request',
      code: 'AKYC05',
      niaCode: null,
      charged: false,
      verificationId: null,
      reference: trimmedRef,
      person: null,
      balance: null,
      requestId: null,
      httpStatus: 400,
      message: 'Invalid verification reference.',
    };
  }

  const imgCheck = validateKycImage(image);
  if (!imgCheck.valid) {
    return {
      verified: false,
      status: 'invalid_request',
      code: 'AKYC04',
      niaCode: null,
      charged: false,
      verificationId: null,
      reference: trimmedRef,
      person: null,
      balance: null,
      requestId: null,
      httpStatus: 400,
      message: imgCheck.error,
    };
  }

  const apiKey = process.env.MOOLRE_KYC_VAS_KEY?.trim();
  if (!apiKey) {
    return {
      verified: false,
      status: 'error',
      code: 'AKYC03',
      niaCode: null,
      charged: false,
      verificationId: null,
      reference: trimmedRef,
      person: null,
      balance: null,
      requestId: null,
      httpStatus: 500,
      message: 'ID verification service is not configured on the server.',
    };
  }

  const endpoint =
    process.env.MOOLRE_KYC_API_URL?.trim() || 'https://api.moolre.com/open/kyc/verify';

  const payload = {
    pin_number: normalizedPin,
    image: image.trim(),
    reference: trimmedRef,
    include_photo: Boolean(includePhoto),
  };

  if (sandboxStatus && process.env.NODE_ENV !== 'production') {
    payload.status = sandboxStatus;
  }

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-VASKEY': apiKey,
        'X-Moolre-Http-Status': 'strict',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
    });
  } catch (err) {
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      verified: false,
      status: 'error',
      code: 'AKYC11',
      niaCode: null,
      charged: false,
      verificationId: null,
      reference: trimmedRef,
      person: null,
      balance: null,
      requestId: null,
      httpStatus: 502,
      message: isTimeout
        ? 'ID verification timed out while contacting NIA. Please try again.'
        : 'Could not reach the ID verification service. Please try again.',
    };
  }

  const body = await response.json().catch(() => null);
  const code = body?.code || (response.ok ? 'AKYC00' : 'AKYC99');
  const data = body?.data && typeof body.data === 'object' ? body.data : null;
  const niaCode = data?.nia_code ?? null;
  const requestId = body?.meta?.requestid || response.headers?.get?.('x-request-id') || null;
  const verificationId = data?.verification_id ?? null;
  const balance = typeof data?.balance === 'number' ? data.balance : null;
  const charged = Boolean(data?.charged);

  // Success: AKYC00 + status === 1 + data.status === 'verified'
  if (body?.status === 1 && code === 'AKYC00' && data?.status === 'verified') {
    return {
      verified: true,
      status: 'verified',
      code: 'AKYC00',
      niaCode: niaCode || '00',
      charged,
      verificationId,
      reference: data?.reference || trimmedRef,
      person: data?.person || null,
      balance,
      requestId,
      httpStatus: 200,
      message: body?.message || 'Successful Verification',
    };
  }

  // Not verified: face mismatch (01) or watch list (03)
  if (code === 'AKYC07') {
    const isWatchList = niaCode === '03';
    return {
      verified: false,
      status: 'failed',
      code: 'AKYC07',
      niaCode,
      charged,
      verificationId,
      reference: data?.reference || trimmedRef,
      person: data?.person || null,
      balance,
      requestId,
      httpStatus: 422,
      message: isWatchList
        ? 'Your Ghana Card could not be verified due to an NIA watch list notice. Please resolve this at an NIA office.'
        : 'Your selfie did not match the photo on your Ghana Card. Please retake a clear, well-lit selfie and check your card number.',
    };
  }

  // NIA unavailable / error (not charged)
  if (code === 'AKYC11') {
    return {
      verified: false,
      status: 'error',
      code: 'AKYC11',
      niaCode,
      charged: false,
      verificationId,
      reference: data?.reference || trimmedRef,
      person: null,
      balance,
      requestId,
      httpStatus: 502,
      message: 'ID verification is temporarily unavailable from NIA. Please try again shortly.',
    };
  }

  // No credits left
  if (code === 'AKYC10') {
    return {
      verified: false,
      status: 'no_credits',
      code: 'AKYC10',
      niaCode: null,
      charged: false,
      verificationId: null,
      reference: trimmedRef,
      person: null,
      balance: balance ?? 0,
      requestId,
      httpStatus: 503,
      message: 'ID verification is temporarily unavailable. Please try again later or contact support.',
    };
  }

  // Bad image (AKYC04)
  if (code === 'AKYC04') {
    return {
      verified: false,
      status: 'invalid_request',
      code: 'AKYC04',
      niaCode: null,
      charged: false,
      verificationId: null,
      reference: trimmedRef,
      person: null,
      balance,
      requestId,
      httpStatus: 400,
      message: body?.message || 'Selfie image could not be used. Ensure it is at least 640x480 pixels and under 5MB.',
    };
  }

  // Invalid PIN (AKYC02) or reference (AKYC05)
  if (code === 'AKYC02' || code === 'AKYC05') {
    return {
      verified: false,
      status: 'invalid_request',
      code,
      niaCode: null,
      charged: false,
      verificationId: null,
      reference: trimmedRef,
      person: null,
      balance,
      requestId,
      httpStatus: 400,
      message: body?.message || 'Invalid Ghana Card verification details.',
    };
  }

  // Reference already used (AKYC06)
  if (code === 'AKYC06') {
    return {
      verified: false,
      status: 'error',
      code: 'AKYC06',
      niaCode: null,
      charged: false,
      verificationId,
      reference: trimmedRef,
      person: null,
      balance,
      requestId,
      httpStatus: 409,
      message: 'This verification reference was already used. Please try again.',
    };
  }

  // Wrong key (AKYC03)
  if (code === 'AKYC03') {
    return {
      verified: false,
      status: 'error',
      code: 'AKYC03',
      niaCode: null,
      charged: false,
      verificationId: null,
      reference: trimmedRef,
      person: null,
      balance,
      requestId,
      httpStatus: 500,
      message: 'ID verification service configuration error. Please contact support.',
    };
  }

  return {
    verified: false,
    status: 'error',
    code,
    niaCode,
    charged,
    verificationId,
    reference: trimmedRef,
    person: null,
    balance,
    requestId,
    httpStatus: response.status >= 400 ? response.status : 500,
    message: body?.message || 'Unable to complete ID verification. Please try again.',
  };
}
