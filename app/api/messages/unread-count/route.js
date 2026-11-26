import { createClient, createServiceRoleReadClient, getAuthUserId } from '@/utils/supabase/server';
import { NextResponse } from 'next/server';
import { getUserUnreadSummaryFromRedis, seedUserUnreadHash } from '@/lib/counters';

export async function GET(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);

    if (!userId) {
      return NextResponse.json(
        { unreadCount: 0, unreadConversations: [] },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    // 1. O(1) Redis Hash lookup
    const cached = await getUserUnreadSummaryFromRedis(userId);
    if (cached) {
      return NextResponse.json(cached, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }

    const readClient = createServiceRoleReadClient();
    const unreadMap = {};

    // 2. Indexed per-user conversation_read_state lookup
    const { data: stateRows, error: stateErr } = await readClient
      .from('conversation_read_state')
      .select('conversation_id, unread_count')
      .eq('user_id', userId)
      .gt('unread_count', 0)
      .limit(200);

    if (!stateErr && Array.isArray(stateRows)) {
      for (const row of stateRows) {
        unreadMap[row.conversation_id] = row.unread_count;
      }
    } else {
      // Safe bounded fallback (never scans full conversations table)
      const { data: directConvs } = await readClient
        .from('conversations')
        .select('id')
        .contains('participants', [userId])
        .order('updated_at', { ascending: false })
        .limit(100);

      const convIds = (directConvs || []).map((c) => c.id);
      if (convIds.length > 0) {
        const { data: unreadMsgs } = await readClient
          .from('messages')
          .select('conversation_id')
          .in('conversation_id', convIds)
          .neq('sender_id', userId)
          .or('is_read.eq.false,is_read.is.null')
          .limit(500);

        for (const msg of unreadMsgs || []) {
          unreadMap[msg.conversation_id] = (unreadMap[msg.conversation_id] || 0) + 1;
        }
      }
    }

    await seedUserUnreadHash(userId, unreadMap);
    const unreadConversations = Object.keys(unreadMap);

    return NextResponse.json(
      {
        unreadCount: unreadConversations.length,
        unreadConversations,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('[Unread Count] Error:', err);
    return NextResponse.json(
      { unreadCount: 0, unreadConversations: [] },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
}
