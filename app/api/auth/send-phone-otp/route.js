import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient } from '@/utils/supabase/server';
import { sendMoolreSMS } from '@/lib/moolre';
import { formatToInternationalPhone, isValidInternationalPhone } from '@/utils/phoneUtils';
import { enforceRateLimit } from '@/lib/rateLimit';
import { verifyAppCheck } from '@/lib/appCheck';
import crypto from 'crypto';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

export async function POST(request) {
    try {
        const appCheck = await verifyAppCheck(request, { routeTag: 'send-phone-otp' });
        if (!appCheck.ok) return appCheck.response;

        const supabase = await createClient(request);
        const { data: { user } } = await supabase.auth.getUser();

        if (!user) {
            return NextResponse.json({ error: 'Unauthorized. Please log in.' }, { status: 401, headers: NO_STORE_HEADERS });
        }

        const rlMinute = await enforceRateLimit(request, 'otp', { userId: user.id });
        if (!rlMinute.allowed) return rlMinute.response;

        const rlHourly = await enforceRateLimit(request, 'otpHourly', { userId: user.id });
        if (!rlHourly.allowed) return rlHourly.response;

        const body = await request.json().catch(() => ({}));
        const rawPhone = body.phone;

        if (!rawPhone || typeof rawPhone !== 'string') {
            return NextResponse.json({ error: 'Valid phone number is required' }, { status: 400, headers: NO_STORE_HEADERS });
        }

        const standardizedPhone = formatToInternationalPhone(rawPhone);
        if (!standardizedPhone || !isValidInternationalPhone(standardizedPhone)) {
            return NextResponse.json({ error: 'Please enter a valid phone number' }, { status: 400, headers: NO_STORE_HEADERS });
        }

        // Generate cryptographically secure 5-digit OTP (10000..99999 inclusive; upper bound is exclusive)
        const otp = crypto.randomInt(10000, 100000).toString();
        const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString(); // 10 minutes expiry

        const adminSupabase = createServiceRoleClient();

        // Rate Limiting Check: Check if user has requested an OTP in the last 60 seconds
        const { data: existingVerification, error: checkError } = await adminSupabase
            .from('phone_verifications')
            .select('created_at')
            .eq('user_id', user.id)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (checkError && checkError.code !== 'PGRST116') {
            console.error('Error querying phone_verifications table:', checkError);
            return NextResponse.json({
                error: 'Verification service temporarily unavailable'
            }, { status: 500, headers: NO_STORE_HEADERS });
        }

        if (existingVerification) {
            const timeElapsed = Date.now() - new Date(existingVerification.created_at).getTime();
            const cooldownMs = 60 * 1000;
            if (timeElapsed < cooldownMs) {
                const secondsLeft = Math.ceil((cooldownMs - timeElapsed) / 1000);
                return NextResponse.json({
                    error: `Please wait ${secondsLeft} seconds before requesting a new code.`
                }, { status: 429, headers: NO_STORE_HEADERS });
            }
        }

        // Remove any existing pending OTPs for this user
        await adminSupabase
            .from('phone_verifications')
            .delete()
            .eq('user_id', user.id);

        // Store new OTP session
        const { error: insertError } = await adminSupabase
            .from('phone_verifications')
            .insert({
                user_id: user.id,
                phone: standardizedPhone,
                otp: otp,
                attempts: 0,
                expires_at: expiresAt
            });

        if (insertError) {
            console.error('Error storing phone OTP in database:', insertError);
            return NextResponse.json({
                error: 'Failed to generate verification code'
            }, { status: 500, headers: NO_STORE_HEADERS });
        }

        // Dispatch SMS via Moolre SMS Gateway (keep cooldown row in place to prevent SMS pumping retries)
        try {
            const smsMessage = `Your Kart verification code is ${otp}. Valid for 10 minutes.`;
            await sendMoolreSMS({
                recipient: standardizedPhone,
                message: smsMessage,
            });
        } catch (smsError) {
            console.error('Moolre SMS sending failed:', smsError);

            if (process.env.NODE_ENV === 'development') {
                return NextResponse.json({
                    error: `SMS Error: ${smsError?.message || 'Failed to deliver SMS'}`
                }, { status: 502, headers: NO_STORE_HEADERS });
            }

            return NextResponse.json({
                error: 'Failed to deliver SMS. Please check the phone number and try again shortly.'
            }, { status: 502, headers: NO_STORE_HEADERS });
        }

        return NextResponse.json({
            success: true,
            message: 'Verification code sent successfully to your phone'
        }, { headers: NO_STORE_HEADERS });

    } catch (error) {
        console.error('Send phone OTP fatal error:', error);
        return NextResponse.json({
            error: 'Internal server error'
        }, { status: 500, headers: NO_STORE_HEADERS });
    }
}
