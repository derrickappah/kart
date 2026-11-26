import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { NextResponse } from 'next/server';
import { isValidUuid } from '@/lib/pagination';
import { clearUserUnreadConv } from '@/lib/counters';
import { publishWsEvent } from '@/lib/outbox';

export async function POST(req) {
  try {
    const supabase = await createClient(req);
    const userId = await getAuthUserId(supabase);

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { conversationId } = body || {};
    if (!conversationId || !isValidUuid(conversationId)) {
      return NextResponse.json({ error: 'Valid conversationId is required' }, { status: 400 });
    }

    const adminClient = createServiceRoleClient();

    const { data: conversation, error: convError } = await adminClient
      .from('conversations')
      .select('id, participants')
      .eq('id', conversationId)
      .maybeSingle();

    if (convError || !conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }

    const participants = conversation.participants || [];
    if (!participants.includes(userId)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    let updatedCount = 0;
    const { data: rpcCount, error: rpcError } = await adminClient.rpc('mark_conversation_read', {
      p_conversation_id: conversationId,
      p_user_id: userId,
    });

    if (!rpcError && typeof rpcCount === 'number') {
      updatedCount = rpcCount;
    } else {
      const { error: updateError, count } = await adminClient
        .from('messages')
        .update({ is_read: true }, { count: 'exact' })
        .eq('conversation_id', conversationId)
        .neq('sender_id', userId)
        .or('is_read.eq.false,is_read.is.null');

      if (updateError) {
        console.error('[Mark Read] DB Error:', updateError);
        return NextResponse.json({ error: 'Failed to mark messages as read' }, { status: 500 });
      }
      updatedCount = count ?? 0;
    }

    await Promise.allSettled([
      clearUserUnreadConv(userId, conversationId),
      publishWsEvent(`ws:user:${userId}`, 'unread.cleared', { conversationId }),
      publishWsEvent(`ws:conv:${conversationId}`, 'messages.read', { conversationId, userId }),
    ]);

    return NextResponse.json({ success: true, count: updatedCount });
  } catch (err) {
    console.error('[Mark Read] Server Error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
