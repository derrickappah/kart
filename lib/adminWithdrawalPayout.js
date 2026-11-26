import { NextResponse } from 'next/server.js';
import { requireAdmin } from '@/utils/supabase/server';
import { createTransferRecipient, getBanks, initiateTransfer, verifyTransfer } from '@/lib/paystack';
import { withIdempotency } from '@/lib/idempotency';
import { isValidUuid } from '@/lib/pagination';

const NETWORK_SEARCH_TERMS = {
  MTN: ['MTN', 'mtn'],
  Vodafone: ['Vodafone', 'VODAFONE', 'vodafone', 'Telecel', 'telecel'],
  AirtelTigo: ['AirtelTigo', 'AIRTELTIGO', 'airteltigo', 'Airtel', 'Tigo', 'AT', 'at'],
};

const NETWORK_FALLBACK_CODES = {
  MTN: 'MTN',
  Vodafone: 'VODAFONE',
  AirtelTigo: 'AIRTELTIGO',
};

async function resolveMomoBankCode(momoNetwork) {
  try {
    const banksResponse = await getBanks('GHS');
    const banks = banksResponse?.data || [];
    const searchTerms = NETWORK_SEARCH_TERMS[momoNetwork] || [momoNetwork];
    const match = banks.find((bank) => {
      const bankName = (bank.name || '').toLowerCase();
      return searchTerms.some((term) => bankName.includes(String(term).toLowerCase()));
    });
    if (match?.code) return match.code;
  } catch (err) {
    console.warn('[AdminPayout] Paystack bank lookup fallback:', err?.message);
  }
  return NETWORK_FALLBACK_CODES[momoNetwork] || momoNetwork;
}

export async function handleAdminPaystackWithdrawal(request, { isRetry = false } = {}) {
  try {
    const auth = await requireAdmin(request);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { withdrawalRequestId } = body || {};
    if (!withdrawalRequestId || !isValidUuid(withdrawalRequestId)) {
      return NextResponse.json({ error: 'Valid withdrawalRequestId is required' }, { status: 400 });
    }

    const { adminSupabase, user } = auth;

    return withIdempotency({
      request,
      adminSupabase,
      scope: isRetry ? 'admin:withdrawal:retry' : 'admin:withdrawal:approve',
      userId: user.id,
      payload: { withdrawalRequestId, isRetry },
      handler: async () => {
        // 1. Atomically claim Pending -> Processing with deterministic transfer reference
        const { data: claimed, error: claimErr } = await adminSupabase.rpc('claim_withdrawal_for_payout', {
          p_request_id: withdrawalRequestId,
          p_admin_id: user.id,
        });

        if (claimErr || !claimed) {
          return NextResponse.json(
            { error: claimErr?.message || 'Withdrawal request cannot be claimed' },
            { status: 400 }
          );
        }

        const withdrawAmount = parseFloat(claimed.amount);
        const transferReference = claimed.transfer_reference;

        // 2. If already claimed or retrying, verify existing Paystack transfer before re-sending!
        if (claimed.previous_status === 'Processing' || isRetry) {
          try {
            const existingTransfer = await verifyTransfer(transferReference);
            const tStatus = existingTransfer?.data?.status;
            if (tStatus === 'success' || tStatus === 'pending' || tStatus === 'otp') {
              const { data: finalized } = await adminSupabase.rpc('finalize_withdrawal_payout', {
                p_request_id: withdrawalRequestId,
                p_outcome: 'approved',
                p_admin_id: user.id,
                p_notes: `Verified existing Paystack transfer (${tStatus}). Ref: ${transferReference}`,
                p_manual_meta: {
                  processing_method: 'paystack',
                  transfer_reference: transferReference,
                  transfer_code: existingTransfer?.data?.transfer_code || null,
                },
              });

              return NextResponse.json({
                success: true,
                withdrawal_request: finalized,
                transfer_reference: transferReference,
              });
            }
          } catch {
            // Transfer reference does not exist yet on Paystack; proceed safely
          }
        }

        // 3. Resolve payout details strictly from DB profile & withdrawal request
        const { data: reqUser } = await adminSupabase
          .from('profiles')
          .select('display_name, email, bank_account_details, momo_details')
          .eq('id', claimed.user_id)
          .maybeSingle();

        const reqDetails = claimed.payout_details || {};
        const reqMethod = (claimed.payout_method || '').toLowerCase();

        const bankDetails =
          reqDetails.account_number && reqDetails.bank_code
            ? reqDetails
            : reqUser?.bank_account_details || {};

        const momoDetails =
          reqDetails.number && (reqDetails.provider || reqDetails.network)
            ? { number: reqDetails.number, network: reqDetails.provider || reqDetails.network, name: reqDetails.name }
            : reqUser?.momo_details || {};

        const hasBankDetails = Boolean(bankDetails?.account_number && bankDetails?.bank_code);
        const hasMomoDetails = Boolean(momoDetails?.number && (momoDetails?.network || momoDetails?.provider));

        if (!hasBankDetails && !hasMomoDetails) {
          return NextResponse.json(
            { error: 'Seller has not provided payment details (bank account or mobile money).' },
            { status: 400 }
          );
        }

        const useMomo = reqMethod.includes('momo') || reqMethod.includes('mobile') || (hasMomoDetails && !hasBankDetails);
        const transferType = useMomo ? 'mobile_money' : 'nuban';
        const recipientName =
          (useMomo ? momoDetails.name : bankDetails.account_name) ||
          reqUser?.display_name ||
          reqUser?.email ||
          'Payee';
        const recipientAccountNumber = useMomo ? momoDetails.number : bankDetails.account_number;
        const momoNetwork = useMomo ? momoDetails.network || momoDetails.provider : null;
        let recipientBankCode = useMomo ? null : bankDetails.bank_code;

        try {
          if (useMomo && !recipientBankCode) {
            recipientBankCode = await resolveMomoBankCode(momoNetwork);
          }

          const recipientData = await createTransferRecipient({
            type: transferType,
            name: recipientName,
            account_number: recipientAccountNumber,
            bank_code: recipientBankCode,
            currency: 'GHS',
          });

          const transferData = await initiateTransfer({
            recipient: recipientData.data.recipient_code,
            amount: withdrawAmount,
            reference: transferReference,
            reason: `Withdrawal request ${withdrawalRequestId}`,
          });

          const finalRef = transferData?.data?.reference || transferReference;
          const transferCode = transferData?.data?.transfer_code || null;

          const { data: finalized, error: finalizeErr } = await adminSupabase.rpc('finalize_withdrawal_payout', {
            p_request_id: withdrawalRequestId,
            p_outcome: 'approved',
            p_admin_id: user.id,
            p_notes: `Withdrawal approved via Paystack${isRetry ? ' (retry)' : ''}. Ref: ${finalRef}`,
            p_manual_meta: {
              processing_method: 'paystack',
              transfer_reference: finalRef,
              transfer_code: transferCode,
            },
          });

          if (finalizeErr) {
            throw finalizeErr;
          }

          return NextResponse.json({
            success: true,
            withdrawal_request: finalized,
            transfer_reference: finalRef,
          });
        } catch (paystackError) {
          const nextRetryCount = Number(claimed.paystack_retry_count || 0) + 1;
          // Keep status as 'Processing' if failure might have occurred after transfer dispatch,
          // so retries verify existing Paystack transfer reference before re-initiating.
          await adminSupabase
            .from('withdrawal_requests')
            .update({
              admin_id: user.id,
              admin_notes: `Paystack Error (${nextRetryCount}): ${paystackError.message}`,
              paystack_retry_count: nextRetryCount,
              updated_at: new Date().toISOString(),
            })
            .eq('id', withdrawalRequestId)
            .in('status', ['Pending', 'Processing']);

          return NextResponse.json(
            {
              error: `Paystack transfer failed: ${paystackError.message}`,
              canRetry: true,
              retryCount: nextRetryCount,
            },
            { status: 500 }
          );
        }
      },
    });
  } catch (error) {
    console.error('[AdminPayout] Error:', error);
    return NextResponse.json({ error: error.message || 'Failed to process withdrawal' }, { status: 500 });
  }
}
