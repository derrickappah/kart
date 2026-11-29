import { NextResponse } from 'next/server';
import { createClient, createServiceRoleReadClient, getAuthUserId } from '@/utils/supabase/server';
import { applyKeysetPagination, buildCursorPage, decodeCursor } from '@/lib/pagination';
import { getBatchPresence } from '@/lib/presence';
import { buildCdnImageUrl } from '@/lib/r2';

export async function GET(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const limit = Math.max(1, Math.min(40, parseInt(searchParams.get('limit') || '25', 10) || 25));
    const cursor = decodeCursor(searchParams.get('cursor'));

    const readClient = createServiceRoleReadClient();
    let hasDenormalizedCols = true;
    let query = readClient
      .from('conversations')
      .select('id, participants, product_id, created_at, updated_at, last_message_id, last_message_preview, last_message_sender_id, last_message_at')
      .contains('participants', [userId])
      .order('updated_at', { ascending: false })
      .order('id', { ascending: false });

    if (cursor) {
      query = applyKeysetPagination(query, cursor, { direction: 'desc', sortColumn: 'updated_at' });
    }

    let { data: convs, error } = await query.limit(limit + 1);
    if (error) {
      // Fallback if denormalized last_message_* columns are not yet present
      hasDenormalizedCols = false;
      let fallbackQuery = readClient
        .from('conversations')
        .select('id, participants, product_id, created_at, updated_at')
        .contains('participants', [userId])
        .order('updated_at', { ascending: false })
        .order('id', { ascending: false });
      if (cursor) {
        fallbackQuery = applyKeysetPagination(fallbackQuery, cursor, { direction: 'desc', sortColumn: 'updated_at' });
      }
      const fallbackRes = await fallbackQuery.limit(limit + 1);
      convs = fallbackRes.data;
      error = fallbackRes.error;
      if (error) {
        throw new Error(error.message);
      }
    }

    const page = buildCursorPage(convs || [], limit, { sortColumn: 'updated_at' });
    const list = page.items;
    if (list.length === 0) {
      return NextResponse.json(
        { conversations: [], hasMore: false, nextCursor: null },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const convIds = list.map((c) => c.id);
    const otherUserIds = [...new Set(list.map((c) => c.participants?.find((p) => p !== userId)).filter(Boolean))];
    const productIds = [...new Set(list.map((c) => c.product_id).filter(Boolean))];
    const missingLastMsgConvIds = hasDenormalizedCols
      ? list.filter((c) => !c.last_message_preview).map((c) => c.id)
      : convIds;

    const [profilesRes, productsRes, readStateRes, presenceMap, recentMsgsRes] = await Promise.all([
      otherUserIds.length > 0
        ? readClient
            .from('profiles')
            .select('id, display_name, full_name, avatar_url, is_verified')
            .in('id', otherUserIds)
        : Promise.resolve({ data: [] }),
      productIds.length > 0
        ? readClient
            .from('products')
            .select('id, title, image_url, price')
            .in('id', productIds)
        : Promise.resolve({ data: [] }),
      readClient
        .from('conversation_read_state')
        .select('conversation_id, unread_count')
        .eq('user_id', userId)
        .in('conversation_id', convIds)
        .then((res) => (res.error ? { data: [] } : res))
        .catch(() => ({ data: [] })),
      getBatchPresence(otherUserIds).catch(() => ({})),
      missingLastMsgConvIds.length > 0
        ? readClient
            .from('messages')
            .select('id, conversation_id, sender_id, content, created_at')
            .in('conversation_id', missingLastMsgConvIds)
            .order('created_at', { ascending: false })
            .limit(missingLastMsgConvIds.length * 4)
            .then((res) => (res.error ? { data: [] } : res))
            .catch(() => ({ data: [] }))
        : Promise.resolve({ data: [] }),
    ]);

    const profilesMap = new Map((profilesRes.data || []).map((p) => [p.id, p]));
    const productsMap = new Map((productsRes.data || []).map((p) => [p.id, p]));
    const unreadMap = new Map((readStateRes.data || []).map((r) => [r.conversation_id, r.unread_count || 0]));
    const fallbackLastMsgMap = new Map();
    for (const m of recentMsgsRes.data || []) {
      if (!fallbackLastMsgMap.has(m.conversation_id)) {
        fallbackLastMsgMap.set(m.conversation_id, m);
      }
    }

    const conversations = list.map((c) => {
      const otherId = c.participants?.find((p) => p !== userId);
      const profile = profilesMap.get(otherId);
      const product = productsMap.get(c.product_id);
      const lastMessage = c.last_message_preview
        ? {
            id: c.last_message_id,
            conversation_id: c.id,
            content: c.last_message_preview,
            sender_id: c.last_message_sender_id,
            created_at: c.last_message_at || c.updated_at,
          }
        : fallbackLastMsgMap.get(c.id) || null;
      return {
        ...c,
        otherUser: profile
          ? {
              ...profile,
              avatar_url: buildCdnImageUrl(profile.avatar_url, 'avatar'),
              online: Boolean(presenceMap[otherId]?.online),
              lastSeen: presenceMap[otherId]?.lastSeen || null,
            }
          : { id: otherId || null, display_name: 'Kart User', avatar_url: null, online: false, lastSeen: null },
        product: product
          ? { ...product, image_url: buildCdnImageUrl(product.image_url, 'card') }
          : null,
        lastMessage,
        unreadCount: unreadMap.get(c.id) || 0,
      };
    });

    return NextResponse.json(
      {
        conversations,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('[API GET /messages] Error:', err?.message || err);
    return NextResponse.json(
      { error: 'Failed to load conversations' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
