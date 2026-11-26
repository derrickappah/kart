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
