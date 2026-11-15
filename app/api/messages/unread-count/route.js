import { createClient, createServiceRoleClient } from '@/utils/supabase/server';
import { NextResponse } from 'next/server';

export async function GET() {
  try {
    const supabase = await createClient();

    let userId = null;
    try {
      const { data: claimsData } = await supabase.auth.getClaims();
      userId = claimsData?.claims?.sub || null;
    } catch {
      const { data: { user } } = await supabase.auth.getUser();
      userId = user?.id || null;
    }

    if (!userId) {
      return NextResponse.json({ unreadCount: 0, unreadConversations: [] });
    }

    const adminClient = createServiceRoleClient ? createServiceRoleClient() : supabase;

    // Find all conversations where current user is a participant
    let convs = [];
    const { data: directConvs, error: convError } = await adminClient
      .from('conversations')
      .select('id, participants')
      .contains('participants', [userId]);

    if (convError || !directConvs || directConvs.length === 0) {
      const { data: allConvs } = await adminClient
        .from('conversations')
        .select('id, participants');
      convs = (allConvs || []).filter(c => Array.isArray(c.participants) && c.participants.includes(userId));
    } else {
      convs = directConvs;
    }

    if (!convs || convs.length === 0) {
      return NextResponse.json({ unreadCount: 0, unreadConversations: [] });
    }

    const convIds = convs.map(c => c.id);

    // Filter unread messages directly in SQL rather than scanning all historical messages
    const { data: unreadMsgs, error: msgError } = await adminClient
      .from('messages')
      .select('conversation_id')
      .in('conversation_id', convIds)
      .neq('sender_id', userId)
      .neq('is_read', true);

    if (msgError || !unreadMsgs || unreadMsgs.length === 0) {
      return NextResponse.json({ unreadCount: 0, unreadConversations: [] });
    }

    const unreadConversationIds = new Set(unreadMsgs.map(m => m.conversation_id));

    return NextResponse.json({
      unreadCount: unreadConversationIds.size,
      unreadConversations: Array.from(unreadConversationIds)
    });
  } catch (err) {
    console.error('[Unread Count] Error:', err);
    return NextResponse.json({ unreadCount: 0, unreadConversations: [], error: err.message });
  }
}
