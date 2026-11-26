import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { triggerPushNotification, createNotification } from '@/lib/notifications';
import { isBlockedBetween } from '@/lib/userBlocks';
import { isAudioUrl, isVideoUrl, isImageUrl } from '@/utils/mediaUtils';
import { isValidUuid } from '@/lib/pagination';
import { enforceRateLimit } from '@/lib/rateLimit';
import { incrementUserUnreadConv } from '@/lib/counters';
import { publishWsEvent } from '@/lib/outbox';
import { NextResponse } from 'next/server';

export async function POST(req) {
  try {
    const supabase = await createClient(req);
    const userId = await getAuthUserId(supabase);

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(req, 'mutation', { userId });
    if (!rl.allowed) return rl.response;

    let body;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { conversationId, messageContent } = body || {};
    if (!conversationId || !isValidUuid(conversationId) || typeof messageContent !== 'string' || !messageContent.trim()) {
      return NextResponse.json(
        { error: 'Missing or invalid parameters: conversationId, messageContent' },
        { status: 400 }
      );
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
      return NextResponse.json({ error: 'Forbidden: You are not a participant in this conversation' }, { status: 403 });
    }

    const recipientId = participants.find((p) => p !== userId);
    if (!recipientId) {
      return NextResponse.json({ success: true, message: 'No other participant to notify' });
    }

    const blocked = await isBlockedBetween(adminClient, userId, recipientId);
    if (blocked) {
      return NextResponse.json({ error: 'You cannot message this user.' }, { status: 403 });
    }

    const { data: senderProfile } = await adminClient
      .from('profiles')
      .select('display_name, full_name, avatar_url')
      .eq('id', userId)
      .maybeSingle();

    const senderName = senderProfile?.display_name || senderProfile?.full_name || 'Someone on KART';
    const senderAvatar = senderProfile?.avatar_url || null;

    const isAudio = isAudioUrl(messageContent);
    const isVideo = !isAudio && isVideoUrl(messageContent);
    const isImage = !isAudio && !isVideo && isImageUrl(messageContent);

    const cleanContent = isAudio
      ? '🎤 Sent a voice message'
      : isVideo
        ? '🎥 Sent a video'
        : isImage
          ? '📷 Sent a photo'
          : messageContent.startsWith('http') &&
              (messageContent.includes('storage') || messageContent.includes('chat-attachments') || messageContent.includes('cdn.kart.cx'))
            ? '📎 Sent an attachment'
            : messageContent.length > 100
              ? `${messageContent.slice(0, 97)}...`
              : messageContent;

    const title = `Message from ${senderName}`;

    await Promise.allSettled([
      incrementUserUnreadConv(recipientId, conversationId),
      publishWsEvent(`ws:user:${recipientId}`, 'unread.increment', { conversationId, preview: cleanContent }),
    ]);

    try {
      await createNotification(adminClient, {
        userId: recipientId,
        type: 'message',
        title,
        message: cleanContent,
        relatedOrderId: null,
        options: {
          senderId: userId,
          icon: senderAvatar || '/icon.png',
          avatarUrl: senderAvatar,
          url: `/dashboard/messages/${conversationId}`,
          data: {
            conversation_id: conversationId,
            avatar_url: senderAvatar,
            sender_id: userId,
          },
        },
      });
    } catch {
      await triggerPushNotification(recipientId, title, cleanContent, null, {
        type: 'message',
        senderId: userId,
        icon: senderAvatar || '/icon.png',
        avatarUrl: senderAvatar,
        url: `/dashboard/messages/${conversationId}`,
        data: {
          conversation_id: conversationId,
          avatar_url: senderAvatar,
          sender_id: userId,
        },
      });
    }

    return NextResponse.json({ success: true, message: 'Notification queued' });
  } catch (err) {
    console.error('[Message Notify] Error:', err?.message || err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
