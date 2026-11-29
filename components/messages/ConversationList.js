'use client';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import EmptyStateIllustration from '@/components/EmptyStateIllustration';
import { useEffect, useState, useCallback, useRef } from 'react';
import { createClient } from '../../utils/supabase/client';
import { broadcastMessagesRead } from '@/app/hooks/useUnreadMessagesCount';
import { formatChatTimeAgo, parseSafeDate } from '@/utils/dateUtils';
import { getMessageSnippet } from '@/utils/mediaUtils';
import Link from 'next/link';
import InstantLink from '../InstantLink';
import { usePathname } from 'next/navigation';
import SearchBar from '../SearchBar';
import { getAvatarUrl } from '@/utils/avatar';
import { useSessionUserId } from '@/app/hooks/useSessionUserId';
import { seedChatPreview, usePersistedSWR } from '@/lib/clientCache';

const supabase = createClient();

const getMessagePreview = (content) => {
    return getMessageSnippet(content);
};

export const fetchConversations = async (userId) => {
    try {
        let activeUserId = userId;
        const { data: { session } } = await supabase.auth.getSession();
        if (!activeUserId) {
            activeUserId = session?.user?.id || null;
        }
        if (!activeUserId) {
            return { user: null, conversations: [] };
        }

        const headers = { Accept: 'application/json' };
        if (session?.access_token) {
            headers['Authorization'] = `Bearer ${session.access_token}`;
        }

        const res = await fetch('/api/messages?limit=30', {
            headers,
            credentials: 'include',
        }).catch(() => null);

        if (res?.ok) {
            const payload = await res.json();
            const conversations = Array.isArray(payload?.conversations) ? payload.conversations : [];
            if (conversations.length > 0) {
                return { user: { id: activeUserId }, conversations };
            }
        }

        // Fallback 1: same get_user_inbox RPC used by Android app
        try {
            const { data: inboxRows, error: rpcErr } = await supabase.rpc('get_user_inbox', { p_limit: 40 });
            if (!rpcErr && Array.isArray(inboxRows) && inboxRows.length > 0) {
                const mapped = inboxRows.map((item) => ({
                    id: item.id,
                    updated_at: item.updated_at || item.updatedAt,
                    otherUser: item.other_user || item.otherUser || { id: null, display_name: 'Kart User', avatar_url: null, online: false },
                    product: item.product || null,
                    lastMessage: item.last_message || item.lastMessage || null,
                    unreadCount: item.unread_count ?? item.unreadCount ?? 0,
                }));
                return { user: { id: activeUserId }, conversations: mapped };
            }
        } catch {}

        // Fallback 2: direct Supabase conversations query
        const { data: convs, error: convErr } = await supabase
            .from('conversations')
            .select('id, participants, product_id, created_at, updated_at')
            .contains('participants', [activeUserId])
            .order('updated_at', { ascending: false })
            .limit(30);

        if (convErr || !convs?.length) {
            return { user: { id: activeUserId }, conversations: [] };
        }

        const otherIds = [...new Set(convs.map((c) => c.participants?.find((p) => p !== activeUserId)).filter(Boolean))];
        const productIds = [...new Set(convs.map((c) => c.product_id).filter(Boolean))];
        const convIds = convs.map((c) => c.id);

        const [{ data: profiles }, { data: products }, { data: msgs }] = await Promise.all([
            otherIds.length ? supabase.from('profiles').select('id, display_name, avatar_url, is_verified').in('id', otherIds) : Promise.resolve({ data: [] }),
            productIds.length ? supabase.from('products').select('id, title, image_url, price').in('id', productIds) : Promise.resolve({ data: [] }),
            supabase.from('messages').select('id, conversation_id, sender_id, content, is_read, created_at').in('conversation_id', convIds).order('created_at', { ascending: false }).limit(convIds.length * 4),
        ]);

        const profilesMap = new Map((profiles || []).map((p) => [p.id, p]));
        const productsMap = new Map((products || []).map((p) => [p.id, p]));
        const lastMsgMap = new Map();
        for (const m of msgs || []) {
            if (!lastMsgMap.has(m.conversation_id)) lastMsgMap.set(m.conversation_id, m);
        }

        const fallbackConversations = convs.map((c) => {
            const otherId = c.participants?.find((p) => p !== activeUserId);
            const profile = profilesMap.get(otherId);
            return {
                ...c,
                otherUser: profile
                    ? { ...profile, online: false }
                    : { id: otherId || null, display_name: 'Kart User', avatar_url: null, online: false },
                product: productsMap.get(c.product_id) || null,
                lastMessage: lastMsgMap.get(c.id) || null,
                unreadCount: 0,
            };
        });

        return { user: { id: activeUserId }, conversations: fallbackConversations };
    } catch (err) {
        console.error('fetchConversations error:', err);
        return { user: null, conversations: [] };
    }
};

export default function ConversationList({ isDesktopSplitView = false }) {
    const pathname = usePathname();
    const userId = useSessionUserId();
    const [searchQuery, setSearchQuery] = useState('');

    const { data, isBootstrapping, mutate } = usePersistedSWR(
        'conversations',
        userId,
        fetchConversations,
        {
            requireAuth: true,
            revalidateOnFocus: true,
            dedupingInterval: 10000,
        }
    );
    const isLoading = isBootstrapping || userId === undefined;

    const conversations = data?.conversations || [];

    // Handle local read broadcast from any opened chat
    useEffect(() => {
        const handleLocalRead = (event) => {
            const convId = event.detail?.conversationId;
            if (convId) {
                mutate((prev) => {
                    if (!prev) return prev;
                    return {
                        ...prev,
                        conversations: (prev.conversations || []).map(c => 
                            c.id === convId ? { ...c, unreadCount: 0 } : c
                        )
                    };
                }, false);
            }
            mutate();
        };

        const handleMessagesSearch = (event) => {
            const q = event.detail?.query ?? '';
            setSearchQuery(q);
        };

        window.addEventListener('kart:messages-read', handleLocalRead);
        window.addEventListener('kart:messages-search', handleMessagesSearch);
        return () => {
            window.removeEventListener('kart:messages-read', handleLocalRead);
            window.removeEventListener('kart:messages-search', handleMessagesSearch);
        };
    }, [mutate]);

    // Real-time subscription using user-scoped dedicated WebSocket or calm visibility-aware polling
    useEffect(() => {
        let cancelled = false;
        let pollTimer = null;
        let cleanupRealtime = () => {};

        const onRead = () => mutate();
        if (typeof window !== 'undefined') {
            window.addEventListener('kart:messages-read', onRead);
        }

        import('@/lib/realtimeClient').then(({ getRealtimeClient, isDedicatedRealtimeEnabled }) => {
            if (cancelled) return;
            if (isDedicatedRealtimeEnabled()) {
                const client = getRealtimeClient();
                const unsubUser = userId ? client.subscribe(`user:${userId}`) : () => {};
                const unsubMsg = client.on('message', () => mutate());
                const unsubUnread = client.on('unread', () => mutate());
                const unsubRead = client.on('read', () => mutate());
                cleanupRealtime = () => {
                    unsubMsg();
                    unsubUnread();
                    unsubRead();
                    unsubUser();
                };
            } else {
                pollTimer = setInterval(() => {
                    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                        mutate();
                    }
                }, 20000);
            }
        }).catch(() => {});

        return () => {
            cancelled = true;
            if (typeof window !== 'undefined') {
                window.removeEventListener('kart:messages-read', onRead);
            }
            if (pollTimer) clearInterval(pollTimer);
            cleanupRealtime();
        };
    }, [mutate, userId]);

    // Batched peer presence refresh (only for visible inbox peers, max 40, avoiding global broadcast storms)
    useEffect(() => {
        if (!userId || conversations.length === 0) return;

        let cancelled = false;
        const peerIds = [...new Set(
            conversations.map((c) => c.otherUser?.id || c.participants?.find((p) => p !== userId)).filter(Boolean)
        )].slice(0, 40);

        if (peerIds.length === 0) return;

        const refreshPresence = async () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
            try {
                const { data: { session } } = await supabase.auth.getSession();
                const headers = session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
                await fetch('/api/presence', { method: 'POST', headers, credentials: 'include' }).catch(() => {});
                const res = await fetch(`/api/presence?userIds=${encodeURIComponent(peerIds.join(','))}`, {
                    headers,
                    credentials: 'include',
                });
                if (!res.ok || cancelled) return;
                const { presence } = await res.json();
                if (!presence || cancelled) return;
                mutate((prev) => {
                    if (!prev?.conversations) return prev;
                    return {
                        ...prev,
                        conversations: prev.conversations.map((c) => {
                            const pid = c.otherUser?.id;
                            const status = pid ? presence[pid] : null;
                            if (!status) return c;
                            return {
                                ...c,
                                otherUser: { ...c.otherUser, online: Boolean(status.online), lastSeen: status.lastSeen || null },
                            };
                        }),
                    };
                }, false);
            } catch {}
        };

        refreshPresence();
        const timer = setInterval(refreshPresence, 30000);
        return () => {
            cancelled = true;
            clearInterval(timer);
        };
    }, [userId, conversations.length, mutate]);

    const handleSelectConversation = useCallback((convId) => {
        broadcastMessagesRead(convId);
        mutate((prev) => {
            if (!prev) return prev;
            return {
                ...prev,
                conversations: (prev.conversations || []).map(c => 
                    c.id === convId ? { ...c, unreadCount: 0 } : c
                )
            };
        }, false);
    }, [mutate]);

    const filteredConversations = conversations.filter(conv => {
        const q = searchQuery.toLowerCase();
        return (
            conv.otherUser?.display_name?.toLowerCase().includes(q) ||
            conv.product?.title?.toLowerCase().includes(q) ||
            getMessagePreview(conv.lastMessage?.content)?.toLowerCase().includes(q)
        );
    });

    const [pullDelta, setPullDelta] = useState(0);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [isDragging, setIsDragging] = useState(false);
    const startY = useRef(0);
    const startX = useRef(0);
    const isEligible = useRef(false);
    const mainRef = useRef(null);

    const handleTouchStart = (e) => {
        if (isRefreshing || !mainRef.current) return;
        if (mainRef.current.scrollTop <= 0) {
            startY.current = e.touches[0].clientY;
            startX.current = e.touches[0].clientX;
            isEligible.current = true;
        } else {
            isEligible.current = false;
        }
    };

    const handleTouchMove = (e) => {
        if (!isEligible.current || isRefreshing || !mainRef.current) return;
        if (mainRef.current.scrollTop > 0) {
            isEligible.current = false;
            setPullDelta(0);
            setIsDragging(false);
            return;
        }

        const currentY = e.touches[0].clientY;
        const currentX = e.touches[0].clientX;
        const diffY = currentY - startY.current;
        const diffX = Math.abs(currentX - startX.current);

        if (diffY > 0 && diffY > diffX) {
            setIsDragging(true);
            const friction = 0.4;
            const newDelta = Math.min(diffY * friction, 90);
            setPullDelta(newDelta);
        } else if (diffY <= 0) {
            setPullDelta(0);
            setIsDragging(false);
        }
    };

    const handleTouchEnd = async () => {
        if (!isEligible.current || isRefreshing) return;
        isEligible.current = false;
        setIsDragging(false);

        if (pullDelta > 45) {
            setIsRefreshing(true);
            setPullDelta(45);
            try {
                await mutate();
            } finally {
                setTimeout(() => {
                    setIsRefreshing(false);
                    setPullDelta(0);
                }, 400);
            }
        } else {
            setPullDelta(0);
        }
    };

    return (
        <div
            className={`bg-white dark:bg-[#242428] font-display antialiased flex flex-col overflow-hidden w-full ${isDesktopSplitView ? 'h-full' : ''}`}
            style={isDesktopSplitView ? undefined : { height: 'calc(100dvh - 4rem - max(66px, calc(50px + env(safe-area-inset-bottom, 0px))))' }}
        >
            <div className={`flex flex-col h-full overflow-hidden ${isDesktopSplitView ? 'w-full' : 'w-full max-w-2xl mx-auto'}`}>
                {isDesktopSplitView && (
                    <div className="flex-none px-5 py-3.5 border-b border-gray-100 dark:border-gray-800 bg-white dark:bg-[#242428]">
                        <div className="flex items-center justify-between mb-2.5">
                            <h2 className="text-lg font-bold text-gray-900 dark:text-white tracking-tight">Messages</h2>
                            {conversations.length > 0 && (
                                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#1daddd]/10 text-[#1daddd]">
                                    {conversations.length} {conversations.length === 1 ? 'chat' : 'chats'}
                                </span>
                            )}
                        </div>
                        <div className="relative">
                            <DynamicLucideIcon name="search" size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-500" />
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Search conversations"
                                className="w-full bg-gray-100 dark:bg-gray-800/80 text-gray-900 dark:text-gray-100 text-xs rounded-xl pl-8 pr-8 py-2 border border-transparent focus:border-[#1daddd]/50 focus:bg-white dark:focus:bg-[#181a1d] focus:outline-none transition-all placeholder:text-gray-400 dark:placeholder:text-gray-500"
                            />
                            {searchQuery && (
                                <button
                                    onClick={() => setSearchQuery('')}
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                                >
                                    <DynamicLucideIcon name="close" size={13} />
                                </button>
                            )}
                        </div>
                    </div>
                )}

                {!isDesktopSplitView && (
                    <div 
                        className="flex items-center justify-center overflow-hidden transition-all duration-200"
                        style={{ 
                            height: isRefreshing ? '45px' : `${pullDelta}px`,
                            opacity: Math.min(pullDelta / 35, 1)
                        }}
                    >
                        <div className="flex items-center gap-2 text-xs font-semibold text-[#1daddd]">
                            <div className={`size-4 border-2 border-[#1daddd] border-t-transparent rounded-full ${isRefreshing ? 'animate-spin' : ''}`} 
                                 style={{ transform: !isRefreshing ? `rotate(${pullDelta * 4}deg)` : undefined }} />
                            <span>{isRefreshing ? 'Refreshing...' : pullDelta > 45 ? 'Release to refresh' : 'Pull to refresh'}</span>
                        </div>
                    </div>
                )}

                <main 
                    ref={mainRef}
                    onTouchStart={!isDesktopSplitView ? handleTouchStart : undefined}
                    onTouchMove={!isDesktopSplitView ? handleTouchMove : undefined}
                    onTouchEnd={!isDesktopSplitView ? handleTouchEnd : undefined}
                    onTouchCancel={!isDesktopSplitView ? handleTouchEnd : undefined}
                    className={`flex-1 flex flex-col overflow-y-auto overscroll-contain relative ${isDesktopSplitView ? 'p-2.5 gap-1' : 'px-4 pt-2 pb-6'}`}
                >
                {searchQuery.trim() && (
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 px-1 mb-3">
                        <span>
                            Found <strong className="text-slate-800 dark:text-slate-200">{filteredConversations.length}</strong> {filteredConversations.length === 1 ? 'conversation' : 'conversations'}
                        </span>
                        <button
                            onClick={() => setSearchQuery('')}
                            className="text-primary font-bold hover:underline"
                        >
                            Clear
                        </button>
                    </div>
                )}

                {isLoading ? (
                    <div className="flex flex-col gap-2 animate-pulse">
                        {[1, 2, 3, 4, 5].map(i => (
                            <div key={i} className="flex items-center gap-4 p-4 rounded-xl bg-white dark:bg-[#232628]">
                                <div className="size-14 rounded-full bg-gray-200 dark:bg-gray-700 shrink-0" />
                                <div className="flex-1 flex flex-col gap-2">
                                    <div className="h-4 w-36 bg-gray-200 dark:bg-gray-700 rounded-full" />
                                    <div className="h-3 w-52 bg-gray-100 dark:bg-gray-800 rounded-full" />
                                </div>
                                <div className="h-3 w-8 bg-gray-100 dark:bg-gray-800 rounded-full" />
                            </div>
                        ))}
                    </div>
                ) : filteredConversations.length === 0 ? (
                    searchQuery.trim() ? (
                        <div className="flex-1 flex flex-col items-center justify-center text-center py-8 px-6">
                            <EmptyStateIllustration name="search" size={isDesktopSplitView ? 'sm' : 'md'} className="mb-4" />
                            <h3 className="text-slate-900 dark:text-white font-bold mb-1">No matching messages</h3>
                            <p className="text-slate-500 text-sm mb-4">No conversations match &quot;{searchQuery}&quot;</p>
                            <button
                                onClick={() => setSearchQuery('')}
                                className="h-10 px-6 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs hover:bg-slate-200 dark:hover:bg-slate-700 transition-all active:scale-[0.98]"
                            >
                                Clear Search
                            </button>
                        </div>
                    ) : (
                        <div className="flex-1 flex flex-col items-center justify-center text-center py-8 px-6">
                            <EmptyStateIllustration name="messages" size={isDesktopSplitView ? 'sm' : 'lg'} className="mb-4" priority />
                            <h3 className="text-slate-900 dark:text-white font-bold mb-1">No messages yet</h3>
                            <p className="text-slate-500 text-sm">When you contact a seller, your conversation will appear here.</p>
                        </div>
                    )
                ) : (
                    filteredConversations.map(conv => {
                        const isActive = pathname === `/dashboard/messages/${conv.id}`;
                        const isUnread = (conv.unreadCount || 0) > 0;
                        const lastTimestamp = conv.lastMessage?.created_at || conv.updated_at || conv.created_at;

                        if (isDesktopSplitView) {
                            return (
                                <InstantLink 
                                    key={conv.id} 
                                    href={`/dashboard/messages/${conv.id}`} 
                                    warmInViewport={true}
                                    onWarm={() => seedChatPreview(conv)}
                                    scroll={false}
                                    className="block no-underline"
                                    onClick={() => {
                                        seedChatPreview(conv);
                                        handleSelectConversation(conv.id);
                                    }}
                                >
                                    <div className={`group relative flex items-center gap-3 p-3 rounded-2xl transition-all cursor-pointer ${
                                        isActive 
                                            ? 'bg-[#1daddd]/10 dark:bg-[#1daddd]/15 text-gray-900 dark:text-white' 
                                            : isUnread 
                                            ? 'bg-sky-50/60 dark:bg-sky-950/20 hover:bg-sky-50 dark:hover:bg-sky-950/30' 
                                            : 'hover:bg-gray-100/70 dark:hover:bg-gray-800/50'
                                    }`}>
                                        <div className="relative shrink-0">
                                            <div className="size-11 rounded-full bg-center bg-cover border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden flex items-center justify-center bg-slate-200 dark:bg-slate-700">
                                                <img src={getAvatarUrl(conv.otherUser)} alt={conv.otherUser.display_name} className="w-full h-full object-cover" />
                                            </div>
                                            {conv.otherUser?.online && (
                                                <div className="absolute bottom-0 right-0 size-2.5 bg-green-500 border-2 border-white dark:border-[#242428] rounded-full"></div>
                                            )}
                                        </div>

                                        <div className="flex flex-col flex-1 min-w-0">
                                            <div className="flex items-center justify-between mb-0.5">
                                                <span className={`text-sm truncate ${isActive ? 'font-bold text-[#1daddd]' : isUnread ? 'font-bold text-gray-900 dark:text-white' : 'font-semibold text-gray-800 dark:text-gray-200'}`}>
                                                    {conv.otherUser.display_name}
                                                </span>
                                                <span className={`text-[11px] ${isActive ? 'font-semibold text-[#1daddd]' : isUnread ? 'font-bold text-[#1daddd]' : 'font-normal text-gray-400 dark:text-gray-500'}`}>
                                                    {formatChatTimeAgo(lastTimestamp)}
                                                </span>
                                            </div>
                                            {conv.product?.title && (
                                                <p className="text-[11px] font-medium text-[#1daddd] truncate mb-0.5">
                                                    {conv.product.title}
                                                </p>
                                            )}
                                            <div className="flex items-center justify-between gap-2">
                                                <p className={`text-xs line-clamp-1 ${isUnread ? 'font-semibold text-gray-900 dark:text-gray-200' : 'text-gray-500 dark:text-gray-400'}`}>
                                                    {getMessagePreview(conv.lastMessage?.content)}
                                                </p>
                                                {isUnread && (
                                                    <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#1daddd] px-1.5 text-[10px] font-bold text-white shadow-sm shrink-0">
                                                        {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </InstantLink>
                            );
                        }

                        return (
                            <InstantLink 
                                key={conv.id} 
                                href={`/dashboard/messages/${conv.id}`} 
                                warmInViewport={true}
                                onWarm={() => seedChatPreview(conv)}
                                scroll={false}
                                className="block no-underline"
                                onClick={() => {
                                    seedChatPreview(conv);
                                    handleSelectConversation(conv.id);
                                }}
                            >
                                <div className={`group relative flex items-center gap-4 p-4 mb-2 rounded-xl transition-all active:scale-[0.98] border border-gray-100 dark:border-gray-800 cursor-pointer ${isActive ? 'bg-gray-50 dark:bg-[#232628] shadow-sm' : isUnread ? 'bg-sky-50/40 dark:bg-sky-950/20 shadow-sm border-sky-100 dark:border-sky-900/30' : 'bg-white dark:bg-[#232628] shadow-sm hover:border-gray-200 dark:hover:border-gray-700'}`}>
                                    <div className="relative shrink-0">
                                        <div className="size-14 rounded-full bg-center bg-cover border-2 border-white dark:border-[#242428] shadow-sm overflow-hidden flex items-center justify-center bg-slate-200 dark:bg-slate-700">
                                            <img src={getAvatarUrl(conv.otherUser)} alt={conv.otherUser.display_name} className="w-full h-full object-cover" />
                                        </div>
                                        {conv.otherUser?.online && (
                                            <div className="absolute bottom-0 right-0 size-3.5 bg-green-500 border-2 border-white dark:border-[#242428] rounded-full"></div>
                                        )}
                                    </div>
                                    <div className="flex flex-col flex-1 min-w-0">
                                        <div className="flex items-center justify-between mb-0.5">
                                            <span className={`text-base truncate ${isUnread ? 'font-bold text-gray-900 dark:text-white' : 'font-semibold text-[#111618] dark:text-white'}`}>
                                                {conv.otherUser.display_name}
                                            </span>
                                            <span className={`text-[12px] ${isActive || isUnread ? 'font-semibold text-[#1daddd]' : 'font-normal text-[#5e7d87] dark:text-gray-500'}`}>
                                                {formatChatTimeAgo(lastTimestamp)}
                                            </span>
                                        </div>
                                        {conv.product?.title && (
                                            <p className="text-xs font-medium text-[#1daddd] truncate mb-0.5">
                                                {conv.product.title}
                                            </p>
                                        )}
                                        <div className="flex items-center justify-between gap-2">
                                            <p className={`text-sm line-clamp-1 ${isUnread ? 'font-semibold text-gray-900 dark:text-gray-100' : isActive ? 'font-medium text-[#111618] dark:text-gray-300' : 'text-[#5e7d87] dark:text-gray-400'}`}>
                                                {getMessagePreview(conv.lastMessage?.content)}
                                            </p>
                                            {isUnread && (
                                                <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1.5 text-[10px] font-bold text-white shadow-sm shrink-0">
                                                    {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                                                </span>
                                            )}
                                            {!isUnread && isActive && (
                                                <div className="size-2.5 bg-[#1daddd] rounded-full shrink-0 animate-pulse"></div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </InstantLink>
                        );
                    })
                )}

                {conversations.length > 0 && !isDesktopSplitView && (
                    <div className="py-3 flex flex-col items-center">
                        <div className="w-12 h-1 bg-gray-200 dark:bg-gray-800 rounded-full mb-2"></div>
                        <p className="text-xs text-[#5e7d87] font-medium uppercase tracking-widest">End of Messages</p>
                    </div>
                )}
            </main>

            </div>
        </div>
    );
}
