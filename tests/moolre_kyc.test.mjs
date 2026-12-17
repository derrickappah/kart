import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeGhanaCardPin,
  isValidGhanaCardPin,
  isValidKycReference,
  validateKycImage,
  verifyGhanaCard,
} from '../lib/moolre.js';

const SAMPLE_IMAGE = 'data:image/jpeg;base64,' + Buffer.from('fake-jpeg-bytes-for-unit-test').toString('base64');

test('Ghana Card PIN validation and normalization', () => {
  assert.equal(normalizeGhanaCardPin('  gha-000000111-1 '), 'GHA-000000111-1');
  assert.equal(isValidGhanaCardPin('GHA-000000111-1'), true);
  assert.equal(isValidGhanaCardPin('gha-123456789-0'), true);
  assert.equal(isValidGhanaCardPin('GHA-12345-0'), false);
  assert.equal(isValidGhanaCardPin('123456789'), false);
  assert.equal(isValidGhanaCardPin(''), false);
});

test('KYC reference validation', () => {
  assert.equal(isValidKycReference('KYC-abc123-1700000000-deadbeef'), true);
  assert.equal(isValidKycReference('CUST_1001.v1'), true);
  assert.equal(isValidKycReference(''), false);
  assert.equal(isValidKycReference('invalid ref with spaces'), false);
  assert.equal(isValidKycReference('a'.repeat(65)), false);
});

test('KYC image validation', () => {
  assert.equal(validateKycImage(SAMPLE_IMAGE).valid, true);
  assert.equal(validateKycImage('').valid, false);
  assert.equal(validateKycImage('data:image/gif;base64,R0lGODlh').valid, false);
});

test('verifyGhanaCard handles AKYC00 verified response', async () => {
  const prevKey = process.env.MOOLRE_KYC_VAS_KEY;
  const prevFetch = global.fetch;
  process.env.MOOLRE_KYC_VAS_KEY = 'test-kyc-key';

  let capturedHeaders;
  let capturedBody;
  global.fetch = async (_url, opts) => {
    capturedHeaders = opts.headers;
    capturedBody = JSON.parse(opts.body);
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'x-request-id': 'req_test_00' }),
      json: async () => ({
        status: 1,
        code: 'AKYC00',
        message: 'Successful Verification',
        data: {
          verification_id: 1024,
          reference: 'KYC-TEST-1',
          status: 'verified',
          nia_code: '00',
          charged: true,
          pin_number: 'GHA-000000111-1',
          person: {
            pinNumber: 'GHA-000000111-1',
            forenames: 'Ama',
            surname: 'Mensah',
            gender: 'Female',
          },
          balance: 99,
        },
        meta: { requestid: 'req_test_00', notices: [] },
      }),
    };
  };

  try {
    const res = await verifyGhanaCard({
      pinNumber: 'gha-000000111-1',
      image: SAMPLE_IMAGE,
      reference: 'KYC-TEST-1',
    });

    assert.equal(capturedHeaders['X-API-VASKEY'], 'test-kyc-key');
    assert.equal(capturedHeaders['X-Moolre-Http-Status'], 'strict');
    assert.equal(capturedBody.pin_number, 'GHA-000000111-1');
    assert.equal(res.verified, true);
    assert.equal(res.code, 'AKYC00');
    assert.equal(res.niaCode, '00');
    assert.equal(res.charged, true);
    assert.equal(res.person.forenames, 'Ama');
    assert.equal(res.httpStatus, 200);
  } finally {
    global.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.MOOLRE_KYC_VAS_KEY;
    else process.env.MOOLRE_KYC_VAS_KEY = prevKey;
  }
});

test('verifyGhanaCard handles AKYC07 face mismatch (01) and watch list (03)', async () => {
  const prevKey = process.env.MOOLRE_KYC_VAS_KEY;
  const prevFetch = global.fetch;
  process.env.MOOLRE_KYC_VAS_KEY = 'test-kyc-key';

  try {
    global.fetch = async () => ({
      ok: false,
      status: 422,
      headers: new Headers(),
      json: async () => ({
        status: 0,
        code: 'AKYC07',
        message: 'Unsuccessful Verification',
        data: {
          verification_id: 1025,
          reference: 'KYC-TEST-2',
          status: 'failed',
          nia_code: '01',
          charged: true,
          balance: 98,
        },
        meta: { requestid: 'req_test_01', notices: [] },
      }),
    });

    const noMatch = await verifyGhanaCard({
      pinNumber: 'GHA-000000222-1',
      image: SAMPLE_IMAGE,
      reference: 'KYC-TEST-2',
    });
    assert.equal(noMatch.verified, false);
    assert.equal(noMatch.status, 'failed');
    assert.equal(noMatch.code, 'AKYC07');
    assert.equal(noMatch.niaCode, '01');
    assert.equal(noMatch.httpStatus, 422);
    assert.match(noMatch.message, /did not match/i);

    global.fetch = async () => ({
      ok: false,
      status: 422,
      headers: new Headers(),
      json: async () => ({
        status: 0,
        code: 'AKYC07',
        message: 'Unsuccessful Verification',
        data: {
          verification_id: 1026,
          reference: 'KYC-TEST-3',
          status: 'failed',
          nia_code: '03',
          charged: true,
          balance: 97,
        },
        meta: { requestid: 'req_test_03', notices: [] },
      }),
    });

    const watchList = await verifyGhanaCard({
      pinNumber: 'GHA-000000333-1',
      image: SAMPLE_IMAGE,
      reference: 'KYC-TEST-3',
    });
    assert.equal(watchList.verified, false);
    assert.equal(watchList.niaCode, '03');
    assert.match(watchList.message, /watch list/i);
  } finally {
    global.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.MOOLRE_KYC_VAS_KEY;
    else process.env.MOOLRE_KYC_VAS_KEY = prevKey;
  }
});

test('verifyGhanaCard handles AKYC11 (NIA unavailable) and AKYC10 (no credits)', async () => {
  const prevKey = process.env.MOOLRE_KYC_VAS_KEY;
  const prevFetch = global.fetch;
  process.env.MOOLRE_KYC_VAS_KEY = 'test-kyc-key';

  try {
    global.fetch = async () => ({
      ok: false,
      status: 502,
      headers: new Headers(),
      json: async () => ({
        status: 0,
        code: 'AKYC11',
        message: 'ID verification is not available',
        data: { status: 'error', nia_code: '04', charged: false, balance: 99 },
        meta: { requestid: 'req_test_11', notices: [] },
      }),
    });

    const unavailable = await verifyGhanaCard({
      pinNumber: 'GHA-000000555-1',
      image: SAMPLE_IMAGE,
      reference: 'KYC-TEST-4',
    });
    assert.equal(unavailable.verified, false);
    assert.equal(unavailable.code, 'AKYC11');
    assert.equal(unavailable.charged, false);
    assert.equal(unavailable.httpStatus, 502);

    global.fetch = async () => ({
      ok: false,
      status: 422,
      headers: new Headers(),
      json: async () => ({
        status: 0,
        code: 'AKYC10',
        message: 'You have no verification credits left.',
        data: { balance: 0 },
        meta: { requestid: 'req_test_10', notices: [] },
      }),
    });

    const noCredits = await verifyGhanaCard({
      pinNumber: 'GHA-000000666-1',
      image: SAMPLE_IMAGE,
      reference: 'KYC-TEST-5',
    });
    assert.equal(noCredits.verified, false);
    assert.equal(noCredits.status, 'no_credits');
    assert.equal(noCredits.code, 'AKYC10');
    assert.equal(noCredits.httpStatus, 503);
  } finally {
    global.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.MOOLRE_KYC_VAS_KEY;
    else process.env.MOOLRE_KYC_VAS_KEY = prevKey;
  }
});
