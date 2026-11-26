import { NextResponse } from 'next/server';
import { requireAdmin } from '@/utils/supabase/server';
import { getWebhookLogs } from '@/lib/webhookLogger';

export async function GET(request) {
    if (process.env.NODE_ENV === 'production') {
        return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    try {
        const admin = await requireAdmin(request);
        if (!admin.ok) {
            return NextResponse.json({ error: admin.error }, { status: admin.status });
        }

        const logs = getWebhookLogs();

        return NextResponse.json({
            logs,
            count: logs.length,
            webhook_url: `${process.env.NEXT_PUBLIC_APP_URL || 'https://www.kart.cx'}/api/paystack/webhook`,
            instructions: [
                "1. Check if Paystack is sending webhooks to the URL above",
                "2. Go to Paystack Dashboard > Settings > API Keys & Webhooks",
                "3. Verify the webhook URL matches exactly",
                "4. Check the 'Webhook Logs' tab in Paystack to see delivery attempts",
                "5. If logs are empty here but Paystack shows attempts, check signature verification"
            ]
        });
    } catch (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
