import { NextResponse } from 'next/server';
import { requireAdmin } from '@/utils/supabase/server';
import { withIdempotency } from '@/lib/idempotency';
import { isValidUuid } from '@/lib/pagination';

function sanitizeReceiptUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return parsed.toString();
  } catch {
    // invalid
  }
  return null;
}

export async function POST(request) {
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

    const {
      withdrawalRequestId,
      manualReference,
      manualTransactionId,
      manualReceiptUrl,
      manualNotes,
    } = body || {};

    if (!withdrawalRequestId || !isValidUuid(withdrawalRequestId)) {
      return NextResponse.json({ error: 'Valid withdrawalRequestId is required' }, { status: 400 });
    }

    const safeReceiptUrl = manualReceiptUrl ? sanitizeReceiptUrl(manualReceiptUrl) : null;
    if (manualReceiptUrl && !safeReceiptUrl) {
      return NextResponse.json({ error: 'manualReceiptUrl must be a valid HTTPS URL' }, { status: 400 });
    }

    const { adminSupabase, user } = auth;

    return withIdempotency({
      request,
      adminSupabase,
      scope: 'admin:withdrawal:manual-approve',
      userId: user.id,
      payload: { withdrawalRequestId, manualReference, manualTransactionId, manualNotes },
      handler: async () => {
        const notes = `Manually processed outside Paystack. ${manualNotes ? `Notes: ${String(manualNotes).slice(0, 500)}` : ''}`.trim();
        const { data: finalized, error } = await adminSupabase.rpc('finalize_withdrawal_payout', {
          p_request_id: withdrawalRequestId,
          p_outcome: 'approved',
          p_admin_id: user.id,
          p_notes: notes,
          p_manual_meta: {
            processing_method: 'manual',
            manual_reference: manualReference ? String(manualReference).slice(0, 120) : null,
            manual_transaction_id: manualTransactionId ? String(manualTransactionId).slice(0, 120) : null,
            manual_receipt_url: safeReceiptUrl,
            manual_notes: manualNotes ? String(manualNotes).slice(0, 500) : null,
          },
        });

        if (error) {
          return NextResponse.json({ error: error.message || 'Failed to manually approve withdrawal' }, { status: 400 });
        }

        return NextResponse.json({
          success: true,
          withdrawal_request: finalized,
        });
      },
    });
  } catch (error) {
    console.error('Manual approve withdrawal error:', error);
    return NextResponse.json({ error: error.message || 'Failed to manually approve withdrawal' }, { status: 500 });
  }
}
