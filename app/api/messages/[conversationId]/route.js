import { NextResponse } from 'next/server';
import {
  createClient,
  createServiceRoleClient,
  createServiceRoleReadClient,
  getAuthUserId,
} from '@/utils/supabase/server';
import { applyKeysetPagination, buildCursorPage, decodeCursor, isValidUuid } from '@/lib/pagination';
import { enforceRateLimit } from '@/lib/rateLimit';
import { incrementUserUnreadConv } from '@/lib/counters';
import { publishWsEvent } from '@/lib/outbox';
import { isBlockedBetween } from '@/lib/userBlocks';

export async function GET(request, { params }) {
  try {
    const { conversationId } = await params;
    if (!isValidUuid(conversationId)) {
      return NextResponse.json({ error: 'Invalid conversation ID' }, { status: 400 });
    }

    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const readClient = createServiceRoleReadClient();
    const { data: conv } = await readClient
      .from('conversations')
      .select('id, participants')
      .eq('id', conversationId)
      .maybeSingle();

    if (!conv || !Array.isArray(conv.participants) || !conv.participants.includes(userId)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const limit = Math.max(1, Math.min(100, parseInt(searchParams.get('limit') || '50', 10) || 50));
    const cursor = decodeCursor(searchParams.get('cursor'));

    let query = readClient
      .from('messages')
      .select('id, conversation_id, sender_id, content, is_read, created_at')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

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
        messages: [...page.items].reverse(),
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('[API GET /messages/[conversationId]] Error:', err?.message || err);
    return NextResponse.json(
      { error: 'Failed to load messages' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

export async function POST(request, { params }) {
  try {
    const { conversationId } = await params;
    if (!isValidUuid(conversationId)) {
      return NextResponse.json({ error: 'Invalid conversation ID' }, { status: 400 });
    }

    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(request, 'mutation', { userId });
    if (!rl.allowed) return rl.response;

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const content = typeof body?.content === 'string' ? body.content.trim() : '';
    if (!content || content.length > 5000) {
      return NextResponse.json({ error: 'Message content must be between 1 and 5000 characters' }, { status: 400 });
    }

    const adminSupabase = createServiceRoleClient();
    const { data: conv } = await adminSupabase
      .from('conversations')
      .select('id, participants')
      .eq('id', conversationId)
      .maybeSingle();

    if (!conv || !Array.isArray(conv.participants) || !conv.participants.includes(userId)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const recipients = conv.participants.filter((p) => p && p !== userId);
    for (const recipientId of recipients) {
      if (await isBlockedBetween(adminSupabase, userId, recipientId)) {
        return NextResponse.json({ error: 'You cannot message this user.' }, { status: 403 });
      }
    }

    const { data: inserted, error: insertErr } = await adminSupabase
      .from('messages')
      .insert({
        conversation_id: conversationId,
        sender_id: userId,
        content,
        is_read: false,
      })
      .select('id, conversation_id, sender_id, content, is_read, created_at')
      .single();

    if (insertErr) {
      throw new Error(insertErr.message);
    }

    await Promise.allSettled([
      publishWsEvent(`ws:conv:${conversationId}`, 'message.new', inserted),
      ...recipients.flatMap((rid) => [
        incrementUserUnreadConv(rid, conversationId),
        publishWsEvent(`ws:user:${rid}`, 'unread.increment', { conversationId, message: inserted }),
      ]),
    ]);

    return NextResponse.json(
      { success: true, message: inserted },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[API POST /messages/[conversationId]] Error:', err?.message || err);
    return NextResponse.json(
      { error: 'Failed to send message' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
