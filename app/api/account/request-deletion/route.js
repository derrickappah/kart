import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };
const DELETION_COLUMNS = 'id, user_id, email, reason, status, created_at, updated_at';

export async function POST(request) {
    try {
        const supabase = await createClient(request);
        const { data: { user } } = await supabase.auth.getUser();

        if (!user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
        }

        const rl = await enforceRateLimit(request, 'mutation', { userId: user.id });
        if (!rl.allowed) return rl.response;

        const body = await request.json().catch(() => ({}));
        const reason = typeof body?.reason === 'string'
            ? (body.reason.trim().slice(0, 1000) || null)
            : null;

        const adminSupabase = createServiceRoleClient();

        // Check if user already has a deletion request
        const { data: existingRequest, error: checkError } = await adminSupabase
            .from('account_deletion_requests')
            .select('id, status')
            .eq('user_id', user.id)
            .maybeSingle();

        if (checkError) {
            console.error('Error checking existing request:', checkError);
            return NextResponse.json(
                { error: 'Failed to check existing request' },
                { status: 500, headers: NO_STORE_HEADERS }
            );
        }

        // If a pending or approved request already exists, prevent duplicate
        if (existingRequest) {
            if (existingRequest.status === 'pending') {
                return NextResponse.json(
                    { error: 'You already have a pending deletion request' },
                    { status: 409, headers: NO_STORE_HEADERS }
                );
            }
            if (existingRequest.status === 'approved') {
                return NextResponse.json(
                    { error: 'Your account deletion has already been approved' },
                    { status: 409, headers: NO_STORE_HEADERS }
                );
            }
            // If status is 'rejected', allow creating a new request
            const { error: deleteError } = await adminSupabase
                .from('account_deletion_requests')
                .delete()
                .eq('id', existingRequest.id)
                .eq('user_id', user.id)
                .eq('status', 'rejected');

            if (deleteError) {
                console.error('Error deleting old request:', deleteError);
                return NextResponse.json(
                    { error: 'Failed to process request' },
                    { status: 500, headers: NO_STORE_HEADERS }
                );
            }
        }

        // Create new deletion request
        const { data: deletionRequest, error: insertError } = await adminSupabase
            .from('account_deletion_requests')
            .insert({
                user_id: user.id,
                email: user.email,
                reason,
                status: 'pending'
            })
            .select(DELETION_COLUMNS)
            .single();

        if (insertError) {
            console.error('Error creating deletion request:', insertError);
            return NextResponse.json(
                { error: 'Failed to create deletion request' },
                { status: 500, headers: NO_STORE_HEADERS }
            );
        }

        return NextResponse.json({
            success: true,
            request: deletionRequest
        }, { headers: NO_STORE_HEADERS });
    } catch (error) {
        console.error('Deletion request error:', error);
        return NextResponse.json(
            { error: 'Failed to process deletion request' },
            { status: 500, headers: NO_STORE_HEADERS }
        );
    }
}

// GET endpoint to check deletion request status
export async function GET(request) {
    try {
        const supabase = await createClient(request);
        const { data: { user } } = await supabase.auth.getUser();

        if (!user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
        }

        const { data: deletionRequest, error } = await supabase
            .from('account_deletion_requests')
            .select(DELETION_COLUMNS)
            .eq('user_id', user.id)
            .maybeSingle();

        if (error) {
            console.error('Error fetching deletion request:', error);
            return NextResponse.json(
                { error: 'Failed to fetch deletion request' },
                { status: 500, headers: NO_STORE_HEADERS }
            );
        }

        return NextResponse.json({
            request: deletionRequest
        }, { headers: NO_STORE_HEADERS });
    } catch (error) {
        console.error('Deletion request fetch error:', error);
        return NextResponse.json(
            { error: 'Failed to fetch deletion request' },
            { status: 500, headers: NO_STORE_HEADERS }
        );
    }
}
