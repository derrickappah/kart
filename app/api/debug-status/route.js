import { NextResponse } from 'next/server';
import { requireAdmin } from '@/utils/supabase/server';

export async function GET(request) {
    if (process.env.NODE_ENV === 'production') {
        return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const admin = await requireAdmin(request);
    if (!admin.ok) {
        return NextResponse.json({ error: admin.error }, { status: admin.status });
    }
    const { user, adminSupabase } = admin;

    const { data: existingStatuses } = await adminSupabase
        .from('subscriptions')
        .select('status')
        .limit(100);

    let statuses = [];
    if (existingStatuses) {
        statuses = [...new Set(existingStatuses.map(s => s.status))];
    }

    // Try to find the check constraint definition
    const { data: constraints, error: constraintError } = await adminSupabase
        .rpc('get_check_constraints', { table_name: 'subscriptions' });

    return NextResponse.json({
        existing_statuses: statuses,
        constraint_rpc_error: constraintError,
        constraints,
        user_id: user.id
    });
}
