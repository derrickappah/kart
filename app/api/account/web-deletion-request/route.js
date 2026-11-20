import { NextResponse } from 'next/server';
import { createServiceRoleClient } from '@/utils/supabase/server';
import { Resend } from 'resend';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Public endpoint backing https://www.kart.cx/delete-account for users
 * who uninstalled the app or cannot log in.
 */
export async function POST(request) {
    try {
        const body = await request.json().catch(() => null);
        if (!body || typeof body !== 'object') {
            return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
        }

        // Honeypot check to silently drop automated spam submissions
        if (body.website) {
            return NextResponse.json({
                success: true,
                message: 'If an account matches the email provided, your deletion request has been logged for review.',
            });
        }

        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 40) : '';
        const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 1000) : '';

        if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
            return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 });
        }

        const adminSupabase = createServiceRoleClient();
        const combinedReason = [
            '[Web Deletion Form]',
            phone ? `Phone: ${phone}` : null,
            reason ? `Reason: ${reason}` : null,
        ]
            .filter(Boolean)
            .join(' | ');

        // Look up profile by email (case-insensitive exact match)
        const { data: profile, error: profileError } = await adminSupabase
            .from('profiles')
            .select('id, email')
            .ilike('email', email)
            .limit(1)
            .maybeSingle();

        if (profileError) {
            console.error('[WebDeletionRequest] Profile lookup error:', profileError.message);
        }

        if (profile?.id) {
            const { data: existingRequest } = await adminSupabase
                .from('account_deletion_requests')
                .select('id, status')
                .eq('user_id', profile.id)
                .maybeSingle();

            if (!existingRequest) {
                const { error: insertError } = await adminSupabase
                    .from('account_deletion_requests')
                    .insert({
                        user_id: profile.id,
                        email: profile.email || email,
                        reason: combinedReason,
                        status: 'pending',
                    });

                if (insertError) {
                    console.error('[WebDeletionRequest] Insert error:', insertError.message);
                }
            } else if (existingRequest.status === 'rejected') {
                const { error: updateError } = await adminSupabase
                    .from('account_deletion_requests')
                    .update({
                        status: 'pending',
                        reason: combinedReason,
                    })
                    .eq('id', existingRequest.id);

                if (updateError) {
                    console.error('[WebDeletionRequest] Update error:', updateError.message);
                }
            }
        }

        // Notify support team via Resend when configured (covers unlinked emails too)
        const apiKey = process.env.RESEND_API_KEY;
        if (apiKey) {
            try {
                const resend = new Resend(apiKey);
                await resend.emails.send({
                    from: 'Kart <noreply@kart.cx>',
                    to: ['kartzendo@gmail.com'],
                    subject: `KART Web Account Deletion Request - ${email}`,
                    html: `
                        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 20px;">
                            <h2 style="margin: 0 0 12px; color: #111827;">New Web Account Deletion Request</h2>
                            <p style="margin: 0 0 8px; color: #374151;"><strong>Email:</strong> ${escapeHtml(email)}</p>
                            <p style="margin: 0 0 8px; color: #374151;"><strong>Phone:</strong> ${escapeHtml(phone || 'Not provided')}</p>
                            <p style="margin: 0 0 8px; color: #374151;"><strong>Matched User ID:</strong> ${escapeHtml(profile?.id || 'No matching profile found')}</p>
                            <p style="margin: 0 0 16px; color: #374151;"><strong>Reason:</strong> ${escapeHtml(reason || 'Not provided')}</p>
                        </div>
                    `,
                });
            } catch (emailErr) {
                console.warn('[WebDeletionRequest] Support email notice failed:', emailErr?.message);
            }
        }

        // Always return a uniform response to prevent account enumeration
        return NextResponse.json({
            success: true,
            message: 'If an account is associated with that email, your deletion request has been received and will be processed within 7 business days.',
        });
    } catch (err) {
        console.error('[WebDeletionRequest] Unexpected error:', err);
        return NextResponse.json(
            { error: 'Unable to submit your request right now. Please try again or email kartzendo@gmail.com.' },
            { status: 500 }
        );
    }
}
