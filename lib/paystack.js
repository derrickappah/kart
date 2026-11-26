/**
 * Hardened Paystack API Client with timeouts, URI encoding, and Redis bank caching.
 */
import { getOrSet } from './cache.js';

const PAYSTACK_BASE_URL = 'https://api.paystack.co';
const PAYSTACK_TIMEOUT_MS = 10_000;

function getPaystackSecret() {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) {
    throw new Error('PAYSTACK_SECRET_KEY is not configured');
  }
  return secret;
}

async function parseErrorResponse(response, fallback) {
  try {
    const data = await response.json();
    return data?.message || fallback;
  } catch {
    return fallback;
  }
}

export async function initializePayment({ amount, email, reference, callback_url, metadata = {}, currency }) {
  const secret = getPaystackSecret();
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error('Payment amount must be a positive finite number');
  }

  const amountInSmallestUnit = Math.round(numericAmount * 100);
  if (amountInSmallestUnit < 10) {
    throw new Error('Payment amount is below minimum chargeable pesewas');
  }

  const requestBody = {
    amount: amountInSmallestUnit,
    email,
    reference,
    callback_url,
    metadata,
  };

  const useCurrency = process.env.PAYSTACK_USE_CURRENCY === 'true';
  const paymentCurrency = currency || process.env.PAYSTACK_CURRENCY;
  if (useCurrency === true && paymentCurrency) {
    requestBody.currency = paymentCurrency;
  }

  const response = await fetch(`${PAYSTACK_BASE_URL}/transaction/initialize`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(PAYSTACK_TIMEOUT_MS),
  });

  if (!response.ok) {
    const msg = await parseErrorResponse(response, 'Failed to initialize payment');
    throw new Error(msg);
  }

  return response.json();
}

export async function verifyTransaction(reference) {
  const secret = getPaystackSecret();
  if (!reference || typeof reference !== 'string') {
    throw new Error('Payment reference is required');
  }

  const response = await fetch(
    `${PAYSTACK_BASE_URL}/transaction/verify/${encodeURIComponent(reference.trim())}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(PAYSTACK_TIMEOUT_MS),
    }
  );

  if (!response.ok) {
    const msg = await parseErrorResponse(response, 'Failed to verify transaction');
    throw new Error(msg);
  }

  return response.json();
}

export async function getBanks(currency = 'GHS') {
  const secret = getPaystackSecret();
  const safeCurrency = /^[A-Z]{3}$/i.test(String(currency)) ? String(currency).toUpperCase() : 'GHS';

  return getOrSet(
    `paystack:banks:${safeCurrency}`,
    async () => {
      const response = await fetch(
        `${PAYSTACK_BASE_URL}/bank?currency=${encodeURIComponent(safeCurrency)}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${secret}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(PAYSTACK_TIMEOUT_MS),
        }
      );

      if (!response.ok) {
        const msg = await parseErrorResponse(response, 'Failed to fetch banks');
        throw new Error(msg);
      }

      return response.json();
    },
    3600,
    { staticSafe: false }
  );
}

export async function createTransferRecipient({ type, name, account_number, bank_code, currency = 'GHS' }) {
  const secret = getPaystackSecret();
  const requestBody = { type, name, account_number, currency };
  if (bank_code) {
    requestBody.bank_code = bank_code;
  }

  const response = await fetch(`${PAYSTACK_BASE_URL}/transferrecipient`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(PAYSTACK_TIMEOUT_MS),
  });

  if (!response.ok) {
    const msg = await parseErrorResponse(response, 'Failed to create transfer recipient');
    throw new Error(`${msg} (type: ${type}, bank_code: ${bank_code || 'not provided'})`);
  }

  return response.json();
}

export async function initiateTransfer({ recipient, amount, reference, reason }) {
  const secret = getPaystackSecret();
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error('Transfer amount must be positive');
  }

  const response = await fetch(`${PAYSTACK_BASE_URL}/transfer`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      source: 'balance',
      amount: Math.round(numericAmount * 100),
      recipient,
      reference,
      reason,
      currency: 'GHS',
    }),
    signal: AbortSignal.timeout(PAYSTACK_TIMEOUT_MS),
  });

  if (!response.ok) {
    const msg = await parseErrorResponse(response, 'Failed to initiate transfer');
    throw new Error(msg);
  }

  return response.json();
}

export async function verifyTransfer(reference) {
  const secret = getPaystackSecret();
  if (!reference || typeof reference !== 'string') {
    throw new Error('Transfer reference is required');
  }

  const response = await fetch(
    `${PAYSTACK_BASE_URL}/transfer/verify/${encodeURIComponent(reference.trim())}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(PAYSTACK_TIMEOUT_MS),
    }
  );

  if (!response.ok) {
    const msg = await parseErrorResponse(response, 'Failed to verify transfer');
    throw new Error(msg);
  }

  return response.json();
}
