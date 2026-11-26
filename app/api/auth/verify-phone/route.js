import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient } from '@/utils/supabase/server';
import { formatToInternationalPhone } from '@/utils/phoneUtils';
import { enforceRateLimit } from '@/lib/rateLimit';
import { invalidateProfileCache } from '@/lib/cache';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

export async function POST(request) {
    try {
        const supabase = await createClient(request);
        const { data: { user } } = await supabase.auth.getUser();

        if (!user) {
            return NextResponse.json({ error: 'Unauthorized. Please log in.' }, { status: 401, headers: NO_STORE_HEADERS });
        }

        const rl = await enforceRateLimit(request, 'otpVerify', { userId: user.id });
        if (!rl.allowed) return rl.response;

        const body = await request.json().catch(() => ({}));
        const otp = typeof body?.otp === 'string' ? body.otp.trim() : '';

        if (!otp || otp.length > 16) {
            return NextResponse.json({ error: 'Verification code is required' }, { status: 400, headers: NO_STORE_HEADERS });
        }

        const adminSupabase = createServiceRoleClient();
        const { data: result, error: rpcError } = await adminSupabase.rpc('verify_user_otp', {
            p_kind: 'phone',
            p_user_id: user.id,
            p_otp: otp,
            p_expected_email: null,
            p_max_attempts: 5,
        });

        if (rpcError) {
            console.error('verify_user_otp (phone) error:', rpcError);
            return NextResponse.json(
                { error: 'Failed to verify phone number' },
                { status: 500, headers: NO_STORE_HEADERS }
            );
        }

        if (!result?.ok) {
            return NextResponse.json(
                { error: result?.error || 'Invalid verification code.' },
                { status: Number(result?.status) || 400, headers: NO_STORE_HEADERS }
            );
        }

        await invalidateProfileCache(user.id).catch(() => {});

        const standardizedPhone = formatToInternationalPhone(result.phone) || result.phone;

        return NextResponse.json({
            success: true,
            message: 'Phone number verified and updated successfully',
            phone: standardizedPhone
        }, { headers: NO_STORE_HEADERS });

    } catch (error) {
        console.error('Verify phone fatal error:', error);
        return NextResponse.json({
            error: 'Internal server error'
        }, { status: 500, headers: NO_STORE_HEADERS });
    }
}
