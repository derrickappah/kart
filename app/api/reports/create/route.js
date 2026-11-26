import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { isValidUuid } from '@/lib/pagination';

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(request, 'report', { userId: user.id });
    if (!rl.allowed) return rl.response;

    const body = await request.json().catch(() => ({}));
    const { productId, reportedUserId } = body;
    const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 200) : '';
    const description = typeof body?.description === 'string'
      ? (body.description.trim().slice(0, 2000) || null)
      : null;

    if ((!productId && !reportedUserId) || !reason) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    if ((productId && !isValidUuid(productId)) || (reportedUserId && !isValidUuid(reportedUserId))) {
      return NextResponse.json({ error: 'Invalid target identifier' }, { status: 400 });
    }

    if (reportedUserId && reportedUserId === user.id) {
      return NextResponse.json({ error: 'Cannot report your own account' }, { status: 400 });
    }

    // Create report
    const { error } = await supabase
      .from('reports')
      .insert({
        reporter_id: user.id,
        product_id: productId || null,
        reported_user_id: reportedUserId || null,
        reason,
        description,
        status: 'Pending',
      });

    if (error) {
      console.error('Error creating report:', error);
      return NextResponse.json({ error: 'Failed to create report' }, { status: 500 });
    }

    return NextResponse.json({ message: 'Report submitted successfully' });
  } catch (error) {
    console.error('Create report error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
