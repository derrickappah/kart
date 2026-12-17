import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { invalidateProductCaches, invalidateProfileCache } from '@/lib/cache';
import {
  verifyGhanaCard,
  normalizeGhanaCardPin,
  isValidGhanaCardPin,
  validateKycImage,
} from '@/lib/moolre';

function buildUniqueKycReference(userId) {
  const shortUser = String(userId || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'USR';
  const rand = crypto.randomBytes(4).toString('hex');
  return `KYC-${shortUser}-${Date.now()}-${rand}`;
}

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(request, 'mutation', { userId: user.id });
    if (!rl.allowed) return rl.response;

    const body = await request.json().catch(() => ({}));
    const rawPin = body?.pinNumber || body?.pin_number || body?.idNumber || '';
    const pinNumber = normalizeGhanaCardPin(rawPin);
    const image = typeof body?.image === 'string' ? body.image.trim() : '';

    if (!isValidGhanaCardPin(pinNumber)) {
      return NextResponse.json(
        {
          verified: false,
          code: 'AKYC02',
          error: 'Please enter a valid Ghana Card number in the format GHA-XXXXXXXXX-X.',
        },
        { status: 400 }
      );
    }

    const imageCheck = validateKycImage(image);
    if (!imageCheck.valid) {
      return NextResponse.json(
        {
          verified: false,
          code: 'AKYC04',
          error: imageCheck.error,
        },
        { status: 400 }
      );
    }

    const adminSupabase = createServiceRoleClient();

    // Prevent redundant paid checks if user is already verified
    const { data: profile } = await adminSupabase
      .from('profiles')
      .select('is_verified, verification_status')
      .eq('id', user.id)
      .maybeSingle();

    if (profile?.is_verified || profile?.verification_status === 'Approved') {
      return NextResponse.json(
        {
          verified: true,
          alreadyVerified: true,
          message: 'Your account is already verified.',
        },
        { status: 200 }
      );
    }

    const reference = buildUniqueKycReference(user.id);
    const result = await verifyGhanaCard({
      pinNumber,
      image,
      reference,
      includePhoto: false,
    });

    const now = new Date().toISOString();

    if (result.verified) {
      const { error: insertError } = await adminSupabase.from('verification_requests').insert({
        user_id: user.id,
        student_id: pinNumber,
        status: 'Approved',
        kyc_provider: 'moolre',
        kyc_reference: result.reference,
        kyc_verification_id: result.verificationId,
        kyc_code: result.code,
        nia_code: result.niaCode,
        kyc_charged: result.charged,
        kyc_person: result.person,
        kyc_request_id: result.requestId,
        updated_at: now,
      });

      if (insertError) {
        console.error('[KYC] Failed to record approved verification_requests row:', insertError);
      }

      const { error: profileError } = await adminSupabase
        .from('profiles')
        .update({
          is_verified: true,
          verification_status: 'Approved',
          student_id: pinNumber,
          updated_at: now,
        })
        .eq('id', user.id);

      if (profileError) {
        console.error('[KYC] Failed to update profile after AKYC00:', profileError);
        return NextResponse.json(
          {
            verified: false,
            error: 'Verification succeeded with NIA, but we could not update your profile. Please contact support.',
            requestId: result.requestId,
          },
          { status: 500 }
        );
      }

      const { data: sellerProds } = await adminSupabase
        .from('products')
        .select('id')
        .eq('seller_id', user.id)
        .limit(200);

      await Promise.allSettled([
        adminSupabase.from('notifications').insert({
          user_id: user.id,
          type: 'VerificationApproved',
          title: 'Identity Verified',
          message: 'Your Ghana Card has been verified with NIA! Your account is now verified.',
        }),
        invalidateProfileCache(user.id),
        invalidateProductCaches((sellerProds || []).map((p) => p.id)),
      ]);

      return NextResponse.json({
        verified: true,
        code: result.code,
        verificationId: result.verificationId,
        person: result.person,
        message: 'Your Ghana Card has been successfully verified.',
      });
    }

    // Record failed biometric / watch-list checks for audit trail
    if (result.status === 'failed') {
      const { error: auditErr } = await adminSupabase.from('verification_requests').insert({
        user_id: user.id,
        student_id: pinNumber,
        status: 'Rejected',
        admin_notes: result.message,
        kyc_provider: 'moolre',
        kyc_reference: result.reference,
        kyc_verification_id: result.verificationId,
        kyc_code: result.code,
        nia_code: result.niaCode,
        kyc_charged: result.charged,
        kyc_request_id: result.requestId,
        updated_at: now,
      });
      if (auditErr) {
        console.error('[KYC] Failed to record rejected verification_requests row:', auditErr);
      }
    }

    if (result.code === 'AKYC10' || result.code === 'AKYC03') {
      console.error(
        `[KYC] Moolre service alert (${result.code}) requestId=${result.requestId || 'n/a'} balance=${result.balance}`
      );
    }

    return NextResponse.json(
      {
        verified: false,
        code: result.code,
        niaCode: result.niaCode,
        error: result.message,
      },
      { status: result.httpStatus || 422 }
    );
  } catch (error) {
    console.error('[KYC] Verification route error:', error);
    return NextResponse.json(
      { verified: false, error: 'Server error during ID verification. Please try again.' },
      { status: 500 }
    );
  }
}
