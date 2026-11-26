import { NextResponse } from 'next/server';
import { createClient, createServiceRoleReadClient, getAuthUserId } from '@/utils/supabase/server';
import { applyKeysetPagination, buildCursorPage, decodeCursor } from '@/lib/pagination';

export async function GET(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type') || '';
    const limit = Math.max(1, Math.min(50, parseInt(searchParams.get('limit') || '25', 10) || 25));
    const cursor = decodeCursor(searchParams.get('cursor'));

    const readClient = createServiceRoleReadClient();
    const { data: wallet } = await readClient
      .from('wallets')
      .select('id, balance, pending_balance, currency')
      .eq('user_id', userId)
      .maybeSingle();

    if (!wallet) {
      return NextResponse.json(
        {
          wallet: { balance: 0, pending_balance: 0, currency: 'GHS' },
          transactions: [],
          hasMore: false,
          nextCursor: null,
        },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    let query = readClient
      .from('wallet_transactions')
      .select('id, wallet_id, order_id, transaction_type, amount, balance_before, balance_after, status, reference, description, created_at')
      .eq('wallet_id', wallet.id)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

    if (type && type !== 'all') {
      query = query.eq('transaction_type', type);
    }

    if (cursor) {
      query = applyKeysetPagination(query, cursor, { direction: 'desc', sortColumn: 'created_at' });
    }

    const { data, error } = await query.limit(limit + 1);
    if (error) {
      throw new Error(error.message);
    }

    const page = buildCursorPage(data || [], limit);
    return NextResponse.json(
      {
        wallet,
        transactions: page.items,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('[API GET /wallet/transactions] Error:', err?.message || err);
    return NextResponse.json(
      { error: 'Failed to load wallet transactions' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
