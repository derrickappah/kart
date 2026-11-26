import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { verifyAppCheck } from '@/lib/appCheck';
import crypto from 'crypto';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

export async function POST(request) {
    try {
        const appCheck = await verifyAppCheck(request, { routeTag: 'send-verification-otp' });
        if (!appCheck.ok) return appCheck.response;

        const apiKey = process.env.RESEND_API_KEY;
        if (!apiKey) {
            console.error('RESEND_API_KEY is missing.');
            return NextResponse.json(
                { error: 'Email verification service is currently unavailable.' },
                { status: 500, headers: NO_STORE_HEADERS }
            );
        }

        const supabase = await createClient(request);
        const { data: { user } } = await supabase.auth.getUser();

        if (!user || !user.email) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
        }

        const rlMinute = await enforceRateLimit(request, 'otp', { userId: user.id });
        if (!rlMinute.allowed) return rlMinute.response;

        const rlHourly = await enforceRateLimit(request, 'otpHourly', { userId: user.id });
        if (!rlHourly.allowed) return rlHourly.response;

        // Generate cryptographically secure 5-digit OTP (10000..99999 inclusive)
        const otp = crypto.randomInt(10000, 100000).toString();
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString(); // 15 minutes expiry

        const adminSupabase = createServiceRoleClient();

        // Rate Limiting Check: Check if user has requested an OTP in the last 60 seconds
        const { data: existingVerification } = await adminSupabase
            .from('email_verifications')
            .select('created_at')
            .eq('user_id', user.id)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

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

        // Remove any existing OTPs for this user
        await adminSupabase
            .from('email_verifications')
            .delete()
            .eq('user_id', user.id);

        // Store new OTP
        const { error: insertError } = await adminSupabase
            .from('email_verifications')
            .insert({
                user_id: user.id,
                email: user.email,
                otp: otp,
                expires_at: expiresAt
            });

        if (insertError) {
            console.error('Error storing OTP:', insertError);
            return NextResponse.json({ error: 'Failed to generate verification code' }, { status: 500, headers: NO_STORE_HEADERS });
        }

        // Lazy-import Resend to keep cold-start overhead down
        const { Resend } = await import('resend');
        const resend = new Resend(apiKey);

        try {
            const { error: emailError } = await resend.emails.send({
                from: 'Kart <noreply@kart.cx>',
                to: [user.email],
                subject: 'Verify your email - Kart',
                html: `
                    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 20px;">
                        <p style="color: #333; font-size: 15px; margin: 0 0 16px;">Hi there,</p>
                        <p style="color: #333; font-size: 15px; margin: 0 0 16px;">Here's your verification code for Kart:</p>
                        <div style="background: #f5f5f5; padding: 20px; text-align: center; margin: 20px 0; border-radius: 6px;">
                            <span style="font-size: 32px; font-weight: 700; letter-spacing: 6px; color: #111;">${otp}</span>
                        </div>
                        <p style="color: #555; font-size: 14px; margin: 0 0 8px;">This code expires in 15 minutes.</p>
                        <p style="color: #888; font-size: 13px; margin: 0;">If you didn't request this, you can safely ignore this email.</p>
                        <p style="color: #aaa; font-size: 12px; margin: 32px 0 0; border-top: 1px solid #eee; padding-top: 16px;">Kart</p>
                    </div>
                `,
            });

            if (emailError) {
                console.error('Resend API Error:', emailError);
                return NextResponse.json(
                    {
                        error: process.env.NODE_ENV === 'development'
                            ? `Resend Error: ${emailError.message}`
                            : 'Failed to deliver verification email. Please try again shortly.'
                    },
                    { status: 502, headers: NO_STORE_HEADERS }
                );
            }
        } catch (err) {
            console.error('Failed to send email:', err);
            return NextResponse.json(
                {
                    error: process.env.NODE_ENV === 'development'
                        ? `Mail Client Error: ${err.message}`
                        : 'Failed to deliver verification email. Please try again shortly.'
                },
                { status: 502, headers: NO_STORE_HEADERS }
            );
        }

        return NextResponse.json({
            success: true,
            message: 'Verification code sent to your email'
        }, { headers: NO_STORE_HEADERS });

    } catch (error) {
        console.error('Send verification OTP error:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: NO_STORE_HEADERS });
    }
}
