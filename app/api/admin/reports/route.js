import { NextResponse } from 'next/server';
import { requireAdmin } from '@/utils/supabase/server';
import { isValidUuid } from '@/lib/pagination';

export async function POST(request) {
    try {
        const admin = await requireAdmin(request);
        if (!admin.ok) {
            return NextResponse.json({ error: admin.error }, { status: admin.status });
        }
        const { adminSupabase } = admin;

        const body = await request.json().catch(() => ({}));
        const { reportId, status } = body;

        if (!isValidUuid(reportId)) {
            return NextResponse.json({ error: 'Valid Report ID is required' }, { status: 400 });
        }

        if (!status || !['Resolved', 'Dismissed'].includes(status)) {
            return NextResponse.json({ error: 'Valid status (Resolved or Dismissed) is required' }, { status: 400 });
        }

        // Get report details before updating
        const { data: report, error: reportError } = await adminSupabase
            .from('reports')
            .select('id, status')
            .eq('id', reportId)
            .single();

        if (reportError || !report) {
            return NextResponse.json({ error: 'Report not found' }, { status: 404 });
        }

        // Atomic CAS guard on current status to prevent concurrent admin overwrites
        const { data: updated, error: updateError } = await adminSupabase
            .from('reports')
            .update({
                status,
                updated_at: new Date().toISOString()
            })
            .eq('id', reportId)
            .eq('status', report.status)
            .select('id, status')
            .maybeSingle();

        if (updateError) {
            console.error('Error updating report status:', updateError);
            return NextResponse.json({ error: 'Failed to update report status' }, { status: 500 });
        }

        if (!updated) {
            return NextResponse.json({ error: 'Report status was modified concurrently' }, { status: 409 });
        }

        return NextResponse.json({ success: true, message: `Report successfully marked as ${status}` });
    } catch (error) {
        console.error('Error in reports admin route:', error);
        return NextResponse.json(
            { error: 'Server error' },
            { status: 500 }
        );
    }
}
