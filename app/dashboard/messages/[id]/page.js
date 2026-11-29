'use client';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { mutate as globalMutate } from 'swr';
import { createClient } from '../../../../utils/supabase/client';
import { broadcastMessagesRead } from '@/app/hooks/useUnreadMessagesCount';
import { parseSafeDate } from '@/utils/dateUtils';
import { isVideoUrl } from '@/utils/mediaUtils';
import {
    extractMessageReply,
    encodeMessageReply,
    extractMessageVoice,
    extractMessageImageUrl,
    extractMessageProduct,
    encodeMessageProduct,
    getStructuredMessageSnippet,
} from '@/utils/chatMessageFormat';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import ReportModal from '../../../../components/ReportModal';
import ChatImageLightbox from '../../../../components/messages/ChatImageLightbox';
import { formatPrice } from '../../../../utils/formatters';
import { getAvatarUrl } from '@/utils/avatar';
import { useSessionUserId } from '@/app/hooks/useSessionUserId';
import { getChatPreview, readUserCache, writeUserCache } from '@/lib/clientCache';

function generateWaveformBars(seedStr, count = 26) {
    let hash = 0;
    const str = seedStr || 'default_voice';
    for (let i = 0; i < str.length; i++) {
        hash = (hash << 5) - hash + str.charCodeAt(i);
        hash |= 0;
    }
    const bars = [];
    for (let i = 0; i < count; i++) {
        const v = Math.abs(Math.sin((hash + i * 13) * 0.28) * 0.65 + Math.cos((hash + i * 7) * 0.35) * 0.35);
        const percent = Math.min(100, Math.max(22, Math.round(v * 100)));
        bars.push(percent);
    }
    return bars;
}

function AudioMessageBubble({ src, isMe, initialDuration = 0 }) {
    const audioRef = useRef(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);

    const getInitialDuration = () => {
        if (initialDuration > 0) return initialDuration;
        try {
            if (!src) return 0;
            const u = new URL(src, 'https://dummy.org');
            const d = parseFloat(u.searchParams.get('dur') || '0');
            return isFinite(d) && d > 0 ? d : 0;
        } catch {
            return 0;
        }
    };

    const [duration, setDuration] = useState(getInitialDuration);
    const waveformBars = useMemo(() => generateWaveformBars(src, 28), [src]);

    // Guaranteed full audio length resolution: Web Audio probe for WebM/audio buffers
    useEffect(() => {
        let isMounted = true;
        if (!src) return;

        // 1. URL search param check (already initialized via useState)
        try {
            const u = new URL(src, 'https://dummy.org');
            const qDur = parseFloat(u.searchParams.get('dur') || '0');
            if (qDur > 0 || initialDuration > 0) {
                return;
            }
        } catch {}

        // 2. Exact audio buffer decode probe
        const probeFullAudioDuration = async () => {
            try {
                const AudioCtx = window.AudioContext || window.webkitAudioContext;
                if (!AudioCtx) return;
                const ctx = new AudioCtx();
                const res = await fetch(src);
                const ab = await res.arrayBuffer();
                const decoded = await ctx.decodeAudioData(ab);
                if (isMounted && decoded?.duration && isFinite(decoded.duration) && decoded.duration > 0) {
                    setDuration(decoded.duration);
                }
                ctx.close();
            } catch (e) {
                // Ignore probe errors; HTMLAudioElement loadedmetadata will handle fallback
            }
        };

        probeFullAudioDuration();

        return () => {
            isMounted = false;
        };
    }, [src]);

    const togglePlay = () => {
        const audio = audioRef.current;
        if (!audio) return;

        if (isPlaying) {
            audio.pause();
            setIsPlaying(false);
        } else {
            if (duration > 0 && currentTime >= duration - 0.2) {
                audio.currentTime = 0;
                setCurrentTime(0);
            }
            const playPromise = audio.play();
            if (playPromise !== undefined) {
                playPromise
                    .then(() => setIsPlaying(true))
                    .catch(err => {
                        console.warn('[AudioMessageBubble] Play error:', err);
                        setIsPlaying(false);
                    });
            }
        }
    };

    const handleTimeUpdate = () => {
        const audio = audioRef.current;
        if (!audio) return;
        const curr = audio.currentTime;
        setCurrentTime(curr);

        if (audio.duration && isFinite(audio.duration) && audio.duration > 0 && duration <= 0) {
            setDuration(audio.duration);
        }

        if (duration > 0 && curr >= duration) {
            audio.pause();
            audio.currentTime = 0;
            setIsPlaying(false);
            setCurrentTime(0);
        }
    };

    const handleLoadedMetadata = () => {
        const audio = audioRef.current;
        if (!audio) return;
        const d = audio.duration;
        if (d && isFinite(d) && d > 0) {
            setDuration(d);
        } else {
            // Chromium WebM workaround
            audio.currentTime = 1e101;
            const onSeeked = () => {
                audio.removeEventListener('seeked', onSeeked);
                if (audio.duration && isFinite(audio.duration) && audio.duration > 0) {
                    setDuration(audio.duration);
                }
                audio.currentTime = 0;
            };
            audio.addEventListener('seeked', onSeeked);
        }
    };

    const handleWaveformClick = (e) => {
        const audio = audioRef.current;
        if (!audio || !duration || duration <= 0) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const clickX = e.clientX - rect.left;
        const ratio = Math.max(0, Math.min(1, clickX / rect.width));
        const newTime = ratio * duration;
        audio.currentTime = newTime;
        setCurrentTime(newTime);
    };

    const formatSeconds = (secs) => {
        if (isNaN(secs) || secs <= 0) return '0:00';
        const mins = Math.floor(secs / 60);
        const rem = Math.floor(secs % 60);
        return `${mins}:${rem < 10 ? '0' : ''}${rem}`;
    };

    const progress = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

    return (
        <div className="flex items-center gap-3 py-1.5 px-0.5 min-w-[220px] max-w-[270px]">
            <audio
                ref={audioRef}
                src={src}
                preload="metadata"
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => {
                    setIsPlaying(false);
                    setCurrentTime(0);
                    if (audioRef.current) audioRef.current.currentTime = 0;
                }}
                onTimeUpdate={handleTimeUpdate}
                onLoadedMetadata={handleLoadedMetadata}
                onDurationChange={handleLoadedMetadata}
                onCanPlayThrough={handleLoadedMetadata}
            />

            <button
                type="button"
                onClick={togglePlay}
                className={`size-10 rounded-full flex items-center justify-center shrink-0 shadow-sm transition-transform active:scale-90 ${
                    isMe
                        ? 'bg-white text-[#1daddd] hover:bg-white/95'
                        : 'bg-[#1daddd] text-white hover:bg-[#159ac6]'
                }`}
                aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
            >
                <DynamicLucideIcon name={isPlaying ? 'pause' : 'play_arrow'} className="text-[20px] ml-0.5" />
            </button>

            <div className="flex-1 flex flex-col justify-center min-w-0">
                {/* Waveform Bar Visualizer with Smooth Continuous Fill */}
                <div
                    onClick={handleWaveformClick}
                    className="relative flex items-center justify-between gap-[2px] h-7 cursor-pointer py-1 select-none w-full"
                    title="Tap or scrub to seek"
                >
                    {/* 1. Background Unplayed Waveform Layer */}
                    <div className="absolute inset-0 flex items-center justify-between gap-[2px] pointer-events-none">
                        {waveformBars.map((heightPercent, idx) => (
                            <div
                                key={idx}
                                className={`flex-1 rounded-full ${isMe ? 'bg-white/35' : 'bg-gray-300 dark:bg-gray-600'}`}
                                style={{
                                    height: `${Math.max(5, Math.round((heightPercent / 100) * 22))}px`,
                                }}
                            />
                        ))}
                    </div>

                    {/* 2. Foreground Played Waveform Layer with Hardware-Accelerated Continuous Fill Mask */}
                    <div
                        className="absolute inset-0 flex items-center justify-between gap-[2px] pointer-events-none transition-all duration-75 ease-linear"
                        style={{
                            clipPath: `inset(0 ${Math.max(0, 100 - progress)}% 0 0)`,
                            WebkitClipPath: `inset(0 ${Math.max(0, 100 - progress)}% 0 0)`,
                        }}
                    >
                        {waveformBars.map((heightPercent, idx) => (
                            <div
                                key={idx}
                                className={`flex-1 rounded-full ${isMe ? 'bg-white' : 'bg-[#1daddd]'}`}
                                style={{
                                    height: `${Math.max(5, Math.round((heightPercent / 100) * 22))}px`,
                                }}
                            />
                        ))}
                    </div>
                </div>

                {/* Duration & Playback Time Display */}
                <div className={`flex justify-between items-center text-[10px] font-semibold mt-0.5 select-none ${
                    isMe ? 'text-white/85' : 'text-gray-500 dark:text-gray-400'
                }`}>
                    <span>{formatSeconds(currentTime)}</span>
                    <span>{formatSeconds(duration || 0)}</span>
                </div>
            </div>
        </div>
    );
}

export default function ChatPage() {
    const { id: conversationId } = useParams();
    const searchParams = useSearchParams();
    const sellerId = searchParams.get('seller');
    const attachProductId = searchParams.get('product');
    const supabase = createClient();
    const router = useRouter();
    const sessionUserId = useSessionUserId();

    const initialChatPreview = conversationId && conversationId !== 'new' ? getChatPreview(conversationId) : null;
    const initialCachedChat = sessionUserId && conversationId && conversationId !== 'new'
        ? readUserCache(`chat:${conversationId}`, sessionUserId)
        : undefined;

    const [messages, setMessages] = useState(() => initialCachedChat?.messages || []);
    const [newMessage, setNewMessage] = useState('');
    const [currentUser, setCurrentUser] = useState(() => (sessionUserId ? { id: sessionUserId } : null));
    const currentUserRef = useRef(sessionUserId ? { id: sessionUserId } : null);
    const [otherUser, setOtherUser] = useState(() => initialCachedChat?.otherUser || initialChatPreview?.otherUser || null);
    const [productContext, setProductContext] = useState(() => initialCachedChat?.productContext || initialChatPreview?.product || null);
    const [attachedProduct, setAttachedProduct] = useState(null);
    const [loading, setLoading] = useState(() => !initialCachedChat);
    const [showOptions, setShowOptions] = useState(false);
    const [showReportModal, setShowReportModal] = useState(false);
    const [showBlockModal, setShowBlockModal] = useState(false);
    const [isOtherBlocked, setIsOtherBlocked] = useState(false);
    const [blockLoading, setBlockLoading] = useState(false);
    const [isOtherOnline, setIsOtherOnline] = useState(() => Boolean(initialChatPreview?.otherUser?.online));
    const [isOtherTyping, setIsOtherTyping] = useState(false);
    const [replyingTo, setReplyingTo] = useState(null);
    const [highlightedMessageId, setHighlightedMessageId] = useState(null);
    const [previewImageUrl, setPreviewImageUrl] = useState(null);
    const [swipeState, setSwipeState] = useState({ id: null, offsetX: 0, dragging: false });
    const optionsRef = useRef(null);
    const typingChannelRef = useRef(null);
    const typingStopTimerRef = useRef(null);
    const remoteTypingTimerRef = useRef(null);
    const touchSwipeRef = useRef({ id: null, startX: 0, startY: 0, locked: null, triggered: false });
    const [sending, setSending] = useState(false);
    const [showEmojiPicker, setShowEmojiPicker] = useState(false);
    const [uploading, setUploading] = useState(false);
    const messagesEndRef = useRef(null);
    const messagesContainerRef = useRef(null);
    const fileInputRef = useRef(null);
    const textareaRef = useRef(null);

    // Audio recording state
    const [isRecording, setIsRecording] = useState(false);
    const [recordingDuration, setRecordingDuration] = useState(0);
    const recordingStartTimeRef = useRef(null);
    const mediaRecorderRef = useRef(null);
    const audioChunksRef = useRef([]);
    const recordingTimerRef = useRef(null);
    const streamRef = useRef(null);

    const markConversationAsRead = useCallback(async (convId, userId) => {
        if (!convId || convId === 'new') return;
        
        broadcastMessagesRead(convId);

        const targetUserId = userId || currentUserRef.current?.id;
        if (targetUserId) {
            try {
                supabase
                    .from('messages')
                    .update({ is_read: true })
                    .eq('conversation_id', convId)
                    .neq('sender_id', targetUserId)
                    .then();
            } catch (err) {
                console.warn('[ChatPage] Direct client update non-critical:', err);
            }
        }

        try {
            await fetch('/api/messages/mark-read', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ conversationId: convId }),
            });
        } catch (e) {
            console.error('[ChatPage] mark-as-read API error:', e);
        }

        globalMutate('/api/messages/unread-count');
        if (targetUserId) {
            globalMutate(['conversations', targetUserId]);
        }
    }, [supabase]);

    const scrollToBottom = () => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    };

    // Close options menu when clicking outside
    useEffect(() => {
        const handleClickOutside = (event) => {
            if (optionsRef.current && !optionsRef.current.contains(event.target)) {
                setShowOptions(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, []);

    useEffect(() => {
        let isMounted = true;
        let channel = null;

        const init = async () => {
            try {
                // Fast local session read avoids blocking chat open on an Auth round-trip
                const { data: { session } } = await supabase.auth.getSession();
                const user = session?.user;
                if (!user) {
                    if (isMounted) router.push('/login');
                    return;
                }
                if (!isMounted) return;
                currentUserRef.current = user;
                setCurrentUser(user);

                if (conversationId === 'new') {
                    if (!sellerId) {
                        router.push('/dashboard/messages');
                        return;
                    }

                    // Check if conversation already exists
                    const { data: existingConvs } = await supabase
                        .from('conversations')
                        .select('*')
                        .contains('participants', [user.id, sellerId]);

                    const existing = existingConvs?.find(c => c.participants.includes(sellerId));
                    if (existing) {
                        router.replace(`/dashboard/messages/${existing.id}`);
                        return;
                    }

                    // Fetch seller profile for the "new" state
                    const { data: profile } = await supabase
                        .from('profiles')
                        .select('*')
                        .eq('id', sellerId)
                        .maybeSingle();
                    if (isMounted) {
                        setOtherUser(profile);
                        setLoading(false);
                    }
                    return;
                }

                // Hydrate from local cache immediately if sessionUserId wasn't ready at first render
                const cached = readUserCache(`chat:${conversationId}`, user.id);
                if (cached && isMounted) {
                    if (cached.otherUser) setOtherUser(cached.otherUser);
                    if (cached.productContext) setProductContext(cached.productContext);
                    if (Array.isArray(cached.messages)) setMessages(cached.messages);
                    setLoading(false);
                }

                // Fetch conversation metadata and cursor-bounded messages page via scalable API
                const authHeaders = session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};

                const [{ data: conversation }, msgRes] = await Promise.all([
                    supabase
                        .from('conversations')
                        .select('id, participants, product_id, updated_at')
                        .eq('id', conversationId)
                        .maybeSingle(),
                    fetch(`/api/messages/${conversationId}?limit=50`, {
                        headers: authHeaders,
                        credentials: 'include',
                    }).catch(() => null),
                ]);

                let initialMessages = null;
                if (msgRes?.ok) {
                    const msgPayload = await msgRes.json();
                    initialMessages = Array.isArray(msgPayload?.messages) ? msgPayload.messages : [];
                } else {
                    const { data: fallbackMsgs } = await supabase
                        .from('messages')
                        .select('id, conversation_id, sender_id, content, is_read, created_at')
                        .eq('conversation_id', conversationId)
                        .order('created_at', { ascending: false })
                        .limit(50);
                    initialMessages = fallbackMsgs ? [...fallbackMsgs].reverse() : null;
                }

                let resolvedOtherUser = cached?.otherUser || null;
                let resolvedProduct = cached?.productContext || null;

                if (conversation && isMounted) {
                    const otherParticipantId = conversation.participants?.find(p => p !== user.id);

                    const [profileResult, productResult] = await Promise.all([
                        otherParticipantId ? supabase
                            .from('profiles')
                            .select('*')
                            .eq('id', otherParticipantId)
                            .maybeSingle() : Promise.resolve({ data: null }),
                        conversation.product_id ? supabase
                            .from('products')
                            .select('*')
                            .eq('id', conversation.product_id)
                            .maybeSingle() : Promise.resolve({ data: null })
                    ]);

                    if (profileResult?.data && isMounted) {
                        resolvedOtherUser = profileResult.data;
                        setOtherUser(profileResult.data);
                    }
                    if (productResult?.data && isMounted) {
                        resolvedProduct = productResult.data;
                        setProductContext(productResult.data);
                    }
                }

                if (isMounted) {
                    const freshMessages = initialMessages || [];
                    if (initialMessages) setMessages(freshMessages);
                    setLoading(false);
                    writeUserCache(`chat:${conversationId}`, user.id, {
                        otherUser: resolvedOtherUser,
                        productContext: resolvedProduct,
                        messages: freshMessages.slice(-60),
                    });
                    markConversationAsRead(conversationId, user.id);
                }
            } catch (error) {
                console.error("DEBUG: ChatPage init error:", error);
                if (isMounted) setLoading(false);
            }
        };

        init();

        let cleanupDedicatedWs = () => {};
        if (conversationId !== 'new') {
            const handleIncomingMessage = (incoming) => {
                if (!incoming?.id) return;
                setMessages(prev => {
                    const exists = prev.some(m => m.id === incoming.id);
                    if (exists) return prev;
                    const updated = [...prev, incoming];
                    const uid = currentUserRef.current?.id;
                    if (uid) {
                        const existingCache = readUserCache(`chat:${conversationId}`, uid) || {};
                        writeUserCache(`chat:${conversationId}`, uid, {
                            ...existingCache,
                            messages: updated.slice(-60),
                        });
                    }
                    return updated;
                });

                const currentUserId = currentUserRef.current?.id;
                if (currentUserId && incoming.sender_id !== currentUserId) {
                    markConversationAsRead(conversationId, currentUserId);
                }
            };

            import('@/lib/realtimeClient').then(({ getRealtimeClient, isDedicatedRealtimeEnabled }) => {
                if (!isMounted) return;
                if (isDedicatedRealtimeEnabled()) {
                    const client = getRealtimeClient();
                    const unsubRoom = client.subscribe(`conv:${conversationId}`);
                    const unsubMsg = client.on('message.new', (evt) => {
                        const msg = evt?.payload || evt?.message || evt;
                        if (msg?.conversation_id === conversationId) {
                            handleIncomingMessage(msg);
                        }
                    });
                    cleanupDedicatedWs = () => {
                        unsubMsg();
                        unsubRoom();
                    };
                } else {
                    channel = supabase
                        .channel(`room:${conversationId}`)
                        .on('postgres_changes', {
                            event: 'INSERT',
                            schema: 'public',
                            table: 'messages',
                            filter: `conversation_id=eq.${conversationId}`
                        }, (payload) => handleIncomingMessage(payload.new))
                        .subscribe();
                }
            }).catch(() => {});
        }

        // Window focus and visibility listener to clear badges on app switch/focus
        const handleFocusOrVisible = () => {
            if (document.visibilityState === 'visible' && conversationId && conversationId !== 'new') {
                const currentUserId = currentUserRef.current?.id;
                if (currentUserId) {
                    markConversationAsRead(conversationId, currentUserId);
                }
            }
        };

        window.addEventListener('focus', handleFocusOrVisible);
        document.addEventListener('visibilitychange', handleFocusOrVisible);

        return () => {
            isMounted = false;
            window.removeEventListener('focus', handleFocusOrVisible);
            document.removeEventListener('visibilitychange', handleFocusOrVisible);
            if (channel) supabase.removeChannel(channel);
            cleanupDedicatedWs();
            if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
            if (streamRef.current) streamRef.current.getTracks().forEach(t => t.stop());
        };
    }, [conversationId, sellerId, router, supabase, markConversationAsRead]);

    useEffect(() => {
        scrollToBottom();
    }, [messages]);

    // Load optional ?product=<id> attachment for composer
    useEffect(() => {
        if (!attachProductId) return;
        let active = true;
        supabase
            .from('products')
            .select('id, title, price, image_url, images')
            .eq('id', attachProductId)
            .maybeSingle()
            .then(({ data }) => {
                if (active && data) setAttachedProduct(data);
            })
            .catch(() => {});
        return () => { active = false; };
    }, [attachProductId, supabase]);

    // Check whether otherUser is blocked
    useEffect(() => {
        if (!otherUser?.id || !currentUser?.id) return;
        let active = true;
        (async () => {
            try {
                const { data: { session } } = await supabase.auth.getSession();
                const headers = session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
                const res = await fetch('/api/users/blocked', { headers, credentials: 'include' });
                if (!res.ok || !active) return;
                const payload = await res.json();
                const blockedList = payload?.blockedUsers || payload?.blocked || [];
                const blocked = blockedList.some(
                    (b) => (typeof b === 'string' ? b : b?.blocked_id || b?.id) === otherUser.id
                );
                if (active) setIsOtherBlocked(blocked);
            } catch {}
        })();
        return () => { active = false; };
    }, [otherUser?.id, currentUser?.id, supabase]);

    // Peer online presence polling + heartbeat
    useEffect(() => {
        if (!otherUser?.id || !currentUser?.id || isOtherBlocked) {
            setIsOtherOnline(false);
            return;
        }
        let cancelled = false;
        const refreshPresence = async () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
            try {
                const { data: { session } } = await supabase.auth.getSession();
                const headers = session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
                await fetch('/api/presence', { method: 'POST', headers, credentials: 'include' }).catch(() => {});
                const res = await fetch(`/api/presence?userIds=${encodeURIComponent(otherUser.id)}`, {
                    headers,
                    credentials: 'include',
                });
                if (!res.ok || cancelled) return;
                const { presence } = await res.json();
                const status = presence?.[otherUser.id];
                if (!cancelled && status) {
                    setIsOtherOnline(Boolean(status.online));
                }
            } catch {}
        };
        refreshPresence();
        const timer = setInterval(refreshPresence, 30000);
        return () => {
            cancelled = true;
            clearInterval(timer);
        };
    }, [otherUser?.id, currentUser?.id, isOtherBlocked, supabase]);

    // Live typing indicator channel (Supabase Realtime broadcast)
    useEffect(() => {
        if (!conversationId || conversationId === 'new' || !currentUser?.id) return;
        const typingChannel = supabase
            .channel(`typing:${conversationId}`)
            .on('broadcast', { event: 'typing' }, ({ payload }) => {
                if (!payload || payload.userId === currentUser.id) return;
                if (payload.isTyping) {
                    setIsOtherTyping(true);
                    if (remoteTypingTimerRef.current) clearTimeout(remoteTypingTimerRef.current);
                    remoteTypingTimerRef.current = setTimeout(() => setIsOtherTyping(false), 4000);
                } else {
                    setIsOtherTyping(false);
                    if (remoteTypingTimerRef.current) clearTimeout(remoteTypingTimerRef.current);
                }
            })
            .subscribe();

        typingChannelRef.current = typingChannel;
        return () => {
            if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
            if (remoteTypingTimerRef.current) clearTimeout(remoteTypingTimerRef.current);
            typingChannelRef.current = null;
            supabase.removeChannel(typingChannel);
        };
    }, [conversationId, currentUser?.id, supabase]);

    const broadcastTyping = useCallback((typing) => {
        const ch = typingChannelRef.current;
        const uid = currentUserRef.current?.id;
        if (!ch || !uid || isOtherBlocked) return;
        ch.send({
            type: 'broadcast',
            event: 'typing',
            payload: { userId: uid, isTyping: typing },
        }).catch(() => {});
    }, [isOtherBlocked]);

    const handleInputChange = (value) => {
        setNewMessage(value);
        if (value.trim().length > 0) {
            broadcastTyping(true);
            if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
            typingStopTimerRef.current = setTimeout(() => broadcastTyping(false), 2500);
        } else {
            if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
            broadcastTyping(false);
        }
    };

    const handleBlockUser = async () => {
        if (!otherUser?.id || blockLoading) return;
        setBlockLoading(true);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            const headers = {
                'Content-Type': 'application/json',
                ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
            };
            const res = await fetch('/api/users/block', {
                method: 'POST',
                headers,
                credentials: 'include',
                body: JSON.stringify({ targetUserId: otherUser.id }),
            });
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                throw new Error(err?.error || 'Failed to block user.');
            }
            setIsOtherBlocked(true);
            setIsOtherOnline(false);
            setIsOtherTyping(false);
            setShowBlockModal(false);
        } catch (err) {
            alert(err?.message || 'Failed to block user.');
        } finally {
            setBlockLoading(false);
        }
    };

    const handleUnblockUser = async () => {
        if (!otherUser?.id || blockLoading) return;
        setBlockLoading(true);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            const headers = {
                'Content-Type': 'application/json',
                ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
            };
            const res = await fetch('/api/users/unblock', {
                method: 'POST',
                headers,
                credentials: 'include',
                body: JSON.stringify({ targetUserId: otherUser.id }),
            });
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                throw new Error(err?.error || 'Failed to unblock user.');
            }
            setIsOtherBlocked(false);
        } catch (err) {
            alert(err?.message || 'Failed to unblock user.');
        } finally {
            setBlockLoading(false);
        }
    };

    const triggerReplyForMessage = useCallback((msg) => {
        if (!msg?.id) return;
        const isMe = msg.sender_id === currentUserRef.current?.id;
        setReplyingTo({
            messageId: msg.id,
            senderName: isMe ? 'You' : (otherUser?.display_name || 'Seller'),
            snippet: getStructuredMessageSnippet(msg.content),
        });
        textareaRef.current?.focus();
    }, [otherUser?.display_name]);

    const jumpToMessage = useCallback((targetId) => {
        if (!targetId || typeof document === 'undefined') return;
        const container = messagesContainerRef.current;
        const el = container
            ? container.querySelector(`[data-message-id="${targetId.replace(/"/g, '\\"')}"]`)
            : document.querySelector(`[data-message-id="${targetId.replace(/"/g, '\\"')}"]`);
        if (el && container) {
            const containerRect = container.getBoundingClientRect();
            const elRect = el.getBoundingClientRect();
            const targetTop = Math.max(0, container.scrollTop + (elRect.top - containerRect.top) - 16);
            container.scrollTo({ top: targetTop, behavior: 'smooth' });
            setHighlightedMessageId(targetId);
            setTimeout(() => {
                setHighlightedMessageId((curr) => (curr === targetId ? null : curr));
            }, 1100);
        } else if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'start' });
            setHighlightedMessageId(targetId);
            setTimeout(() => {
                setHighlightedMessageId((curr) => (curr === targetId ? null : curr));
            }, 1100);
        }
    }, []);

    const formatTime = (dateString) => {
        const date = parseSafeDate(dateString);
        return date ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    };

    const addEmoji = (emoji) => {
        setNewMessage(prev => prev + emoji);
        textareaRef.current?.focus();
    };

    // Presigned direct-to-R2 upload primary with backward-compatible /api/upload fallback
    const uploadMediaFile = async (fileOrBlob, fileName, mimeType) => {
        const { data: { session } } = await supabase.auth.getSession();
        const authHeaders = session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
        const resolvedMime = mimeType || fileOrBlob?.type || 'application/octet-stream';

        // Primary: Presigned R2 PUT URL
        if (conversationId && conversationId !== 'new') {
            try {
                const presignRes = await fetch('/api/uploads/presign', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', ...authHeaders },
                    credentials: 'include',
                    body: JSON.stringify({
                        bucket: 'chat-attachments',
                        contentType: resolvedMime,
                        fileSize: fileOrBlob?.size || undefined,
                        conversationId,
                    }),
                });

                if (presignRes.ok) {
                    const presign = await presignRes.json();
                    if (presign?.uploadUrl && presign?.publicUrl) {
                        const putRes = await fetch(presign.uploadUrl, {
                            method: 'PUT',
                            headers: { 'Content-Type': resolvedMime, ...(presign.headers || {}) },
                            body: fileOrBlob,
                        });
                        if (putRes.ok) {
                            return presign.publicUrl;
                        }
                    }
                }
            } catch (presignErr) {
                console.warn('[ChatPage] Presigned upload unavailable, falling back to /api/upload:', presignErr?.message);
            }
        }

        // Secondary fallback: hardened server /api/upload
        const formData = new FormData();
        formData.append('file', fileOrBlob, fileName);
        formData.append('bucket', 'chat-attachments');
        formData.append('filePath', `${conversationId}/${fileName}`);
        formData.append('conversationId', conversationId);
        formData.append('contentType', resolvedMime);

        const res = await fetch('/api/upload', {
            method: 'POST',
            headers: authHeaders,
            credentials: 'include',
            body: formData,
        });

        if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            throw new Error(errBody?.error || `Upload failed (${res.status})`);
        }
        const data = await res.json();
        if (!data?.publicUrl) {
            throw new Error('Upload succeeded without publicUrl');
        }
        return data.publicUrl;
    };

    const handleFileUpload = async (e) => {
        const file = e.target.files?.[0];
        if (!file || !currentUser) return;

        setUploading(true);
        try {
            const fileExt = file.name.split('.').pop();
            const fileName = `${Math.random().toString(36).substring(2)}_${Date.now()}.${fileExt}`;
            const publicUrl = await uploadMediaFile(file, fileName, file.type);
            await sendMessage(publicUrl);
        } catch (error) {
            console.error("Error uploading file:", error);
            alert("Failed to upload file: " + (error.message || "Permission or network error"));
        } finally {
            setUploading(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    // Voice recording handlers
    const startRecording = async () => {
        try {
            if (typeof window !== 'undefined' && window.isSecureContext === false && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
                alert("Microphone recording requires a secure HTTPS connection.");
                return;
            }

            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                alert("Audio recording is not supported in this browser.");
                return;
            }

            // Stop any existing stream tracks
            if (streamRef.current) {
                streamRef.current.getTracks().forEach(t => t.stop());
                streamRef.current = null;
            }

            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true,
                }
            });
            streamRef.current = stream;

            // Safe MediaRecorder instantiation with browser-compatible codecs
            let mediaRecorder;
            const mimeTypes = [
                'audio/webm;codecs=opus',
                'audio/webm',
                'audio/mp4',
                'audio/aac',
                'audio/ogg;codecs=opus',
                'audio/ogg'
            ];

            let selectedMime = '';
            if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
                for (const mime of mimeTypes) {
                    if (MediaRecorder.isTypeSupported(mime)) {
                        selectedMime = mime;
                        break;
                    }
                }
            }

            try {
                mediaRecorder = selectedMime 
                    ? new MediaRecorder(stream, { mimeType: selectedMime }) 
                    : new MediaRecorder(stream);
            } catch (instError) {
                console.warn('[ChatPage] MediaRecorder with options failed, falling back to default:', instError);
                mediaRecorder = new MediaRecorder(stream);
            }

            mediaRecorderRef.current = mediaRecorder;
            audioChunksRef.current = [];

            mediaRecorder.ondataavailable = (event) => {
                if (event.data && event.data.size > 0) {
                    audioChunksRef.current.push(event.data);
                }
            };

            mediaRecorder.onerror = (recErr) => {
                console.error('[ChatPage] MediaRecorder error:', recErr);
                cancelRecording();
            };

            mediaRecorder.start(100);
            recordingStartTimeRef.current = Date.now();
            setIsRecording(true);
            setRecordingDuration(0);

            if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
            recordingTimerRef.current = setInterval(() => {
                setRecordingDuration(prev => prev + 1);
            }, 1000);
        } catch (err) {
            console.error("Error starting recording:", err);
            const errName = err?.name || '';
            const errMsg = String(err?.message || err || '');

            if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
                alert(
                    "Microphone access is not enabled.\n\n" +
                    "To fix this:\n" +
                    "1. Tap the lock/tune icon in your browser address bar and set Microphone to 'Allow'.\n" +
                    "2. If on iOS (iPhone), check iPhone Settings → Safari → Microphone (or Settings → Privacy & Security → Microphone).\n" +
                    "3. If on Android, check Android Settings → Apps → Chrome/Browser → Permissions → Microphone.\n" +
                    "4. Refresh the page after enabling."
                );
            } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
                alert("No microphone found on this device. Please connect a microphone or headset.");
            } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
                alert("Your microphone is currently in use by another app (e.g. phone call, video call, or camera). Please close other apps and try again.");
            } else {
                alert("Could not start audio recording: " + (errMsg || "Unknown error"));
            }
        }
    };

    const cancelRecording = () => {
        if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            mediaRecorderRef.current.onstop = null;
            mediaRecorderRef.current.stop();
        }
        if (streamRef.current) {
            streamRef.current.getTracks().forEach(t => t.stop());
            streamRef.current = null;
        }
        audioChunksRef.current = [];
        setIsRecording(false);
        setRecordingDuration(0);
    };

    const stopAndSendRecording = async () => {
        if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);

        const mediaRecorder = mediaRecorderRef.current;
        if (!mediaRecorder || mediaRecorder.state === 'inactive') {
            cancelRecording();
            return;
        }

        setUploading(true);
        setIsRecording(false);

        mediaRecorder.onstop = async () => {
            try {
                if (streamRef.current) {
                    streamRef.current.getTracks().forEach(t => t.stop());
                    streamRef.current = null;
                }

                const mimeType = mediaRecorder.mimeType || 'audio/webm';
                const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });

                if (audioBlob.size < 100) {
                    setUploading(false);
                    return;
                }

                const durationSecs = Math.max(1, Math.round((Date.now() - (recordingStartTimeRef.current || Date.now())) / 1000));
                const ext = mimeType.includes('mp4') ? 'mp4' : mimeType.includes('ogg') ? 'ogg' : 'webm';
                const fileName = `voice_${Math.random().toString(36).substring(2)}_${Date.now()}.${ext}`;

                const publicUrl = await uploadMediaFile(audioBlob, fileName, mimeType);
                const voiceUrl = publicUrl.includes('?') ? `${publicUrl}&dur=${durationSecs}` : `${publicUrl}?dur=${durationSecs}`;
                await sendMessage(voiceUrl);
            } catch (err) {
                console.error("Error saving voice message:", err);
                alert("Failed to send voice message: " + (err.message || "Please try again."));
            } finally {
                setUploading(false);
                setRecordingDuration(0);
                audioChunksRef.current = [];
            }
        };

        mediaRecorder.stop();
    };

    const formatRecordingTimer = (secs) => {
        const mins = Math.floor(secs / 60);
        const rem = secs % 60;
        return `${mins}:${rem < 10 ? '0' : ''}${rem}`;
    };

    const sendMessage = async (content) => {
        if (!content.trim() || !currentUser || sending) return;

        setSending(true);
        try {
            let activeConversationId = conversationId;

            if (conversationId === 'new') {
                const { data: newConv, error: convError } = await supabase
                    .from('conversations')
                    .insert([{
                        participants: [currentUser.id, sellerId]
                    }])
                    .select()
                    .single();

                if (convError) throw convError;
                activeConversationId = newConv.id;
                router.replace(`/dashboard/messages/${newConv.id}`);
            }

            let sentMsg = null;
            const { data: { session } } = await supabase.auth.getSession();
            const sendHeaders = {
                'Content-Type': 'application/json',
                ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
            };

            const apiRes = await fetch(`/api/messages/${activeConversationId}`, {
                method: 'POST',
                headers: sendHeaders,
                credentials: 'include',
                body: JSON.stringify({ content }),
            }).catch(() => null);

            if (apiRes?.ok) {
                const apiJson = await apiRes.json();
                sentMsg = apiJson?.message || null;
            } else if (apiRes && apiRes.status >= 400 && apiRes.status < 500) {
                const errJson = await apiRes.json().catch(() => ({}));
                throw new Error(errJson?.error || 'Failed to send message');
            } else {
                const { data: fallbackMsg, error } = await supabase
                    .from('messages')
                    .insert([
                        {
                            conversation_id: activeConversationId,
                            sender_id: currentUser.id,
                            content: content,
                            is_read: false
                        }
                    ])
                    .select()
                    .single();
                if (error) throw error;
                sentMsg = fallbackMsg;

                await supabase
                    .from('conversations')
                    .update({ updated_at: new Date().toISOString() })
                    .eq('id', activeConversationId);
            }

            if (sentMsg) {
                setMessages(prev => {
                    const exists = prev.some(m => m.id === sentMsg.id);
                    if (exists) return prev;
                    return [...prev, sentMsg];
                });
            }

            // Dispatch push notification to recipient
            fetch('/api/messages/notify', {
                method: 'POST',
                headers: sendHeaders,
                body: JSON.stringify({
                    conversationId: activeConversationId,
                    messageContent: content
                })
            }).catch(err => {
                console.warn('[Chat] Push dispatch error:', err);
            });

            setNewMessage('');
        } catch (error) {
            console.error("Error sending message:", error);
            alert("Failed to send message: " + (error.message || "Please try again."));
        } finally {
            setSending(false);
        }
    };

    const handleSendMessage = async (e) => {
        if (e) e.preventDefault();
        if (isOtherBlocked) return;
        if (isRecording) {
            await stopAndSendRecording();
            return;
        }
        broadcastTyping(false);
        if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);

        if (attachedProduct) {
            const payload = encodeMessageProduct(attachedProduct, newMessage.trim());
            const finalContent = replyingTo
                ? encodeMessageReply(replyingTo.messageId, replyingTo.senderName, replyingTo.snippet, payload)
                : payload;
            setAttachedProduct(null);
            setReplyingTo(null);
            await sendMessage(finalContent);
            return;
        }

        if (newMessage.trim()) {
            const finalContent = replyingTo
                ? encodeMessageReply(replyingTo.messageId, replyingTo.senderName, replyingTo.snippet, newMessage.trim())
                : newMessage.trim();
            setReplyingTo(null);
            await sendMessage(finalContent);
        }
    };

    const isTyping = newMessage.trim().length > 0 || Boolean(attachedProduct);

    if (loading) {
        return (
            <div className="flex flex-col w-full h-[100dvh] md:h-full bg-[#f6f7f8] dark:bg-[#111d21] animate-pulse">
                {/* Header skeleton */}
                <div className="flex-none bg-white dark:bg-[#232628] px-4 pt-4 pb-3 md:px-6 md:py-0 md:h-16 border-b border-gray-100 dark:border-gray-800 flex items-center gap-3">
                    <div className="size-10 rounded-full bg-gray-200 dark:bg-gray-700" />
                    <div className="flex flex-col gap-1 flex-1">
                        <div className="h-4 w-28 bg-gray-200 dark:bg-gray-700 rounded-full" />
                    </div>
                    <div className="size-8 rounded-full bg-gray-200 dark:bg-gray-700" />
                </div>
                {/* Messages skeleton */}
                <main className="flex-1 px-4 md:px-6 lg:px-8 pt-4 pb-4 flex flex-col gap-3">
                    <div className="flex justify-start"><div className="h-10 w-48 bg-white dark:bg-[#232628] rounded-2xl" /></div>
                    <div className="flex justify-end"><div className="h-10 w-36 bg-[#1daddd]/30 dark:bg-[#1daddd]/20 rounded-2xl" /></div>
                    <div className="flex justify-start"><div className="h-16 w-56 bg-white dark:bg-[#232628] rounded-2xl" /></div>
                    <div className="flex justify-end"><div className="h-10 w-44 bg-[#1daddd]/30 dark:bg-[#1daddd]/20 rounded-2xl" /></div>
                    <div className="flex justify-start"><div className="h-10 w-32 bg-white dark:bg-[#232628] rounded-2xl" /></div>
                    <div className="flex justify-end"><div className="h-20 w-52 bg-[#1daddd]/30 dark:bg-[#1daddd]/20 rounded-2xl" /></div>
                </main>
                {/* Footer skeleton */}
                <div className="flex-none bg-white dark:bg-[#232628] border-t border-gray-100 dark:border-gray-800 p-4 md:px-6 md:py-3.5 flex items-center gap-3">
                    <div className="size-11 rounded-full bg-gray-100 dark:bg-gray-800" />
                    <div className="flex-1 h-11 bg-gray-100 dark:bg-gray-800 rounded-2xl" />
                    <div className="size-11 rounded-full bg-[#1daddd]/30 dark:bg-[#1daddd]/20" />
                </div>
            </div>
        );
    }

    return (
        <div className="flex flex-col w-full h-[100dvh] md:h-full overflow-hidden bg-[#f6f7f8] dark:bg-[#111d21] text-[#111618] dark:text-gray-100 font-display">
            <header className="flex-none bg-white dark:bg-[#242428] border-b border-gray-100 dark:border-gray-800 z-30 shadow-[0_1px_3px_rgba(0,0,0,0.06)] relative">
                {/* Mobile & Small Tablet Header (< md) — matches Android ChatThreadScreen */}
                <div className="flex md:hidden items-center justify-between w-full h-[60px] px-2">
                    <button
                        onClick={() => router.back()}
                        className="size-10 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors text-gray-900 dark:text-white shrink-0"
                        aria-label="Back"
                    >
                        <DynamicLucideIcon name="arrow_back" size={22} />
                    </button>

                    <Link
                        href={otherUser ? `/profile/${otherUser.id}` : '#'}
                        className="flex items-center gap-2.5 flex-1 min-w-0 px-1 py-1 rounded-xl active:bg-gray-100/70 dark:active:bg-gray-800/70 transition-colors"
                    >
                        <div className="relative shrink-0">
                            <div
                                className="size-[38px] rounded-full bg-gray-200 dark:bg-gray-700 bg-cover bg-center overflow-hidden border border-gray-200/80 dark:border-gray-700"
                                style={{ backgroundImage: `url('${getAvatarUrl(otherUser)}')` }}
                            />
                            {!isOtherBlocked && isOtherOnline && (
                                <span className="absolute bottom-0 right-0 size-3 rounded-full bg-emerald-500 border-2 border-white dark:border-[#242428]" />
                            )}
                        </div>
                        <div className="flex flex-col min-w-0 flex-1">
                            <h1 className="text-[15px] font-bold tracking-tight text-gray-900 dark:text-white truncate leading-tight">
                                {otherUser?.display_name || 'Chat'}
                            </h1>
                            {!isOtherBlocked && isOtherTyping ? (
                                <span className="text-[11px] font-semibold text-[#1daddd] leading-tight mt-0.5">Typing...</span>
                            ) : !isOtherBlocked && isOtherOnline ? (
                                <span className="text-[11px] font-medium text-emerald-500 truncate leading-tight mt-0.5">
                                    Online{otherUser?.campus ? ` · ${otherUser.campus}` : ''}
                                </span>
                            ) : otherUser?.campus ? (
                                <span className="text-[11px] text-gray-400 dark:text-gray-500 truncate leading-tight mt-0.5">
                                    {otherUser.campus}
                                </span>
                            ) : null}
                        </div>
                    </Link>

                    <div className="relative shrink-0" ref={optionsRef}>
                        <button
                            onClick={() => setShowOptions(!showOptions)}
                            className={`size-10 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors ${showOptions ? 'bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-white' : 'text-gray-700 dark:text-gray-200'}`}
                            aria-label="More options"
                        >
                            <DynamicLucideIcon name="more_vert" size={22} />
                        </button>

                        {/* Mobile Dropdown Menu */}
                        {showOptions && (
                            <div className="absolute right-0 top-full mt-1.5 w-48 bg-white dark:bg-[#2d2d32] rounded-2xl shadow-xl border border-gray-100 dark:border-gray-700/80 py-1 z-50 origin-top-right animate-in fade-in zoom-in-95 duration-150">
                                {otherUser && (
                                    <Link
                                        href={`/profile/${otherUser.id}`}
                                        className="flex items-center gap-3 px-4 py-3 text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-[#36363c] transition-colors"
                                        onClick={() => setShowOptions(false)}
                                    >
                                        <DynamicLucideIcon name="person" size={18} />
                                        View Profile
                                    </Link>
                                )}
                                <button
                                    onClick={() => {
                                        setShowReportModal(true);
                                        setShowOptions(false);
                                    }}
                                    className="w-full flex items-center gap-3 px-4 py-3 text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-900/15 transition-colors text-left"
                                >
                                    <DynamicLucideIcon name="flag" size={18} />
                                    Report User
                                </button>
                                {otherUser?.id && (
                                    <button
                                        onClick={() => {
                                            setShowOptions(false);
                                            if (isOtherBlocked) {
                                                handleUnblockUser();
                                            } else {
                                                setShowBlockModal(true);
                                            }
                                        }}
                                        disabled={blockLoading}
                                        className={`w-full flex items-center gap-3 px-4 py-3 text-sm font-medium transition-colors text-left ${
                                            isOtherBlocked
                                                ? 'text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-[#36363c]'
                                                : 'text-red-600 hover:bg-red-50 dark:hover:bg-red-900/15'
                                        }`}
                                    >
                                        <DynamicLucideIcon name="block" size={18} />
                                        {isOtherBlocked ? 'Unblock User' : 'Block User'}
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {/* Tablet & Desktop Header (md:) */}
                <div className="hidden md:flex items-center justify-between w-full h-16 px-6">
                    <div className="flex items-center gap-3.5 min-w-0">
                        <Link href={otherUser ? `/profile/${otherUser.id}` : '#'} className="relative group shrink-0">
                            <div
                                className="size-10 rounded-full bg-gray-200 dark:bg-gray-700 bg-cover bg-center overflow-hidden border border-gray-200 dark:border-gray-700 shadow-sm transition-transform group-hover:scale-105"
                                style={{ backgroundImage: `url('${getAvatarUrl(otherUser)}')` }}
                            />
                            {!isOtherBlocked && isOtherOnline && (
                                <span className="absolute bottom-0 right-0 size-3 rounded-full bg-emerald-500 border-2 border-white dark:border-[#242428]" />
                            )}
                        </Link>
                        <div className="flex flex-col justify-center min-w-0">
                            <Link href={otherUser ? `/profile/${otherUser.id}` : '#'} className="hover:text-[#1daddd] transition-colors truncate">
                                <h1 className="text-base font-bold text-gray-900 dark:text-white leading-tight truncate">
                                    {otherUser?.display_name || 'Chat'}
                                </h1>
                            </Link>
                            {!isOtherBlocked && isOtherTyping ? (
                                <span className="text-xs font-semibold text-[#1daddd]">Typing...</span>
                            ) : !isOtherBlocked && isOtherOnline ? (
                                <span className="text-xs font-medium text-emerald-500 truncate">
                                    Online{otherUser?.campus ? ` · ${otherUser.campus}` : ''}
                                </span>
                            ) : otherUser?.campus ? (
                                <span className="text-xs text-gray-400 dark:text-gray-500 truncate">
                                    {otherUser.campus}
                                </span>
                            ) : null}
                        </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                        {otherUser && (
                            <Link
                                href={`/profile/${otherUser.id}`}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-gray-700 dark:text-gray-200 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
                            >
                                <DynamicLucideIcon name="person" size={15} />
                                <span>View Profile</span>
                            </Link>
                        )}
                        {otherUser?.id && (
                            <button
                                onClick={() => (isOtherBlocked ? handleUnblockUser() : setShowBlockModal(true))}
                                disabled={blockLoading}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                                    isOtherBlocked
                                        ? 'text-[#1daddd] bg-[#1daddd]/10 hover:bg-[#1daddd]/20'
                                        : 'text-gray-500 hover:text-red-600 dark:text-gray-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30'
                                }`}
                                title={isOtherBlocked ? 'Unblock User' : 'Block User'}
                            >
                                <DynamicLucideIcon name="block" size={15} />
                                <span>{isOtherBlocked ? 'Unblock' : 'Block'}</span>
                            </button>
                        )}
                        <button
                            onClick={() => setShowReportModal(true)}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-gray-500 hover:text-red-600 dark:text-gray-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                            title="Report User"
                        >
                            <DynamicLucideIcon name="flag" size={15} />
                            <span>Report</span>
                        </button>
                    </div>
                </div>

                {/* Compact Product Context Bar inside header (matches Android) */}
                {productContext && !attachedProduct && (
                    <Link
                        href={`/marketplace/${productContext.id}`}
                        className="flex items-center gap-2.5 px-4 md:px-6 py-2 border-t border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-[#2d2d32]/60 transition-colors"
                    >
                        <div
                            className="size-[38px] rounded-lg bg-gray-200 dark:bg-gray-700 bg-cover bg-center shrink-0"
                            style={{ backgroundImage: `url('${productContext.images?.[0] || productContext.image_url}')` }}
                        />
                        <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium text-gray-900 dark:text-white truncate">{productContext.title}</p>
                            <p className="text-xs font-bold text-[#1daddd]">₵ {formatPrice(productContext.price)}</p>
                        </div>
                        <DynamicLucideIcon name="chevron_right" size={16} className="text-gray-400 shrink-0" />
                    </Link>
                )}
            </header>

            {/* Chat Area */}
            <main
                ref={messagesContainerRef}
                className="relative flex-1 overflow-y-auto overflow-x-hidden overscroll-contain no-scrollbar px-4 md:px-6 lg:px-8 pb-4 md:pb-6 pt-2 md:pt-4 scroll-smooth flex flex-col"
            >
                {[...messages].sort((a, b) => (parseSafeDate(a.created_at)?.getTime() || 0) - (parseSafeDate(b.created_at)?.getTime() || 0)).map((msg, index, sortedMessages) => {
                    const isMe = msg.sender_id === currentUser?.id;
                    const prevMsg = index > 0 ? sortedMessages[index - 1] : null;
                    const nextMsg = index < sortedMessages.length - 1 ? sortedMessages[index + 1] : null;

                    const msgDate = parseSafeDate(msg.created_at);
                    const prevMsgDate = prevMsg ? parseSafeDate(prevMsg.created_at) : null;
                    const nextMsgDate = nextMsg ? parseSafeDate(nextMsg.created_at) : null;

                    // Time gap calculations (in minutes)
                    const timeGapPrev = (prevMsgDate && msgDate) ? (msgDate.getTime() - prevMsgDate.getTime()) / (1000 * 60) : Infinity;
                    const timeGapNext = (nextMsgDate && msgDate) ? (nextMsgDate.getTime() - msgDate.getTime()) / (1000 * 60) : Infinity;

                    // Grouping Logic
                    const isSameSenderPrev = prevMsg?.sender_id === msg.sender_id;
                    const isSameSenderNext = nextMsg?.sender_id === msg.sender_id;

                    const isContinuedFromPrev = isSameSenderPrev && timeGapPrev <= 2;
                    const isContinuedToNext = isSameSenderNext && timeGapNext <= 2;

                    // Border Radius Logic (matches Android 18px bubbles + 4px tail on last in group)
                    const isLastInGroup = !isContinuedToNext;
                    const bubbleShapeClass = isMe
                        ? `rounded-[18px] ${isLastInGroup ? 'rounded-br-[4px]' : ''}`
                        : `rounded-[18px] ${isLastInGroup ? 'rounded-bl-[4px]' : ''}`;
                    const marginTopClass = isContinuedFromPrev ? 'mt-[2px]' : 'mt-2.5';

                    // Time Divider Logic
                    const prevDayStr = prevMsgDate ? prevMsgDate.toDateString() : null;
                    const currDayStr = msgDate ? msgDate.toDateString() : null;
                    const isNewDay = prevDayStr !== currDayStr;
                    const showTimeBreak = !prevMsg || isNewDay || timeGapPrev > 15;

                    const replyPayload = extractMessageReply(msg.content);
                    const bodyContent = replyPayload ? replyPayload.body : msg.content;
                    const voicePayload = extractMessageVoice(bodyContent);
                    const isVideo = !voicePayload && isVideoUrl(bodyContent);
                    const imageUrl = !voicePayload && !isVideo ? extractMessageImageUrl(bodyContent) : null;
                    const productPayload = !voicePayload && !isVideo && !imageUrl ? extractMessageProduct(bodyContent) : null;
                    const isHighlighted = highlightedMessageId && highlightedMessageId === msg.id;

                    const isSwipingThis = swipeState.id === msg.id;
                    const swipeOffsetX = isSwipingThis ? swipeState.offsetX : 0;
                    const swipeProgress = Math.min(1, Math.max(0, swipeOffsetX / 46));

                    return (
                        <div
                            key={msg.id}
                            data-message-id={msg.id}
                            className={`relative flex flex-col w-full rounded-2xl touch-pan-y scroll-mt-4 transition-colors duration-300 ${isHighlighted ? 'bg-[#1daddd]/15' : ''}`}
                            onTouchStart={(e) => {
                                const t = e.touches?.[0];
                                if (t) {
                                    touchSwipeRef.current = {
                                        id: msg.id,
                                        startX: t.clientX,
                                        startY: t.clientY,
                                        locked: null,
                                        triggered: false,
                                    };
                                }
                            }}
                            onTouchMove={(e) => {
                                const t = e.touches?.[0];
                                const ref = touchSwipeRef.current;
                                if (!t || ref.id !== msg.id) return;
                                const dx = t.clientX - ref.startX;
                                const dy = t.clientY - ref.startY;
                                if (ref.locked === null) {
                                    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
                                        ref.locked = dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y';
                                    } else {
                                        return;
                                    }
                                }
                                if (ref.locked !== 'x') return;
                                const raw = Math.max(0, dx);
                                const damped = raw <= 46 ? raw * 0.85 : 46 * 0.85 + (raw - 46) * 0.35;
                                const clamped = Math.min(68, damped);
                                if (!ref.triggered && clamped >= 46) {
                                    ref.triggered = true;
                                    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                                        navigator.vibrate(10);
                                    }
                                }
                                setSwipeState({ id: msg.id, offsetX: clamped, dragging: true });
                            }}
                            onTouchEnd={() => {
                                const ref = touchSwipeRef.current;
                                if (ref.id === msg.id) {
                                    if (ref.triggered) {
                                        triggerReplyForMessage(msg);
                                    }
                                    setSwipeState({ id: msg.id, offsetX: 0, dragging: false });
                                }
                                touchSwipeRef.current = { id: null, startX: 0, startY: 0, locked: null, triggered: false };
                            }}
                            onTouchCancel={() => {
                                setSwipeState({ id: msg.id, offsetX: 0, dragging: false });
                                touchSwipeRef.current = { id: null, startX: 0, startY: 0, locked: null, triggered: false };
                            }}
                        >
                            {showTimeBreak && (
                                <div className="flex justify-center my-6 sticky top-2 z-10">
                                    <span className="text-[10px] font-bold text-gray-400 dark:text-gray-500 bg-white/90 dark:bg-[#1e282c]/90 backdrop-blur-sm px-4 py-1.5 rounded-full uppercase tracking-[0.15em] shadow-sm border border-gray-100 dark:border-gray-800">
                                        {isNewDay && msgDate ? msgDate.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : formatTime(msg.created_at)}
                                    </span>
                                </div>
                            )}

                            <div className="relative flex items-center w-full">
                                {swipeProgress > 0.02 && (
                                    <div
                                        className={`absolute left-1.5 z-10 size-[30px] rounded-full flex items-center justify-center pointer-events-none transition-colors duration-150 ${
                                            swipeProgress >= 1
                                                ? 'bg-[#1daddd] text-white'
                                                : 'bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-300'
                                        }`}
                                        style={{
                                            opacity: swipeProgress,
                                            transform: `scale(${0.85 + 0.15 * swipeProgress})`,
                                        }}
                                        aria-hidden="true"
                                    >
                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                            <polyline points="9 17 4 12 9 7" />
                                            <path d="M20 18v-2a4 4 0 0 0-4-4H4" />
                                        </svg>
                                    </div>
                                )}

                            <div
                                className="w-full"
                                style={{
                                    transform: `translate3d(${swipeOffsetX}px, 0, 0)`,
                                    transition: isSwipingThis && swipeState.dragging
                                        ? 'none'
                                        : 'transform 240ms cubic-bezier(0.23, 1, 0.32, 1)',
                                    willChange: isSwipingThis ? 'transform' : undefined,
                                }}
                            >
                            <div
                                className={`flex items-end gap-1.5 w-full group/msg chat-msg-enter ${isMe ? 'justify-end' : 'justify-start'} ${marginTopClass}`}
                            >
                                {isMe && (
                                    <button
                                        type="button"
                                        onClick={() => triggerReplyForMessage(msg)}
                                        className="chat-reply-trigger p-1.5 rounded-full text-gray-400 hover:text-[#1daddd] hover:bg-gray-200/70 dark:hover:bg-gray-800 self-center shrink-0"
                                        aria-label="Reply to message"
                                        title="Reply"
                                    >
                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                            <polyline points="9 17 4 12 9 7" />
                                            <path d="M20 18v-2a4 4 0 0 0-4-4H4" />
                                        </svg>
                                    </button>
                                )}

                                <div className={`flex flex-col min-w-0 max-w-[82%] sm:max-w-[72%] lg:max-w-[60%] ${isMe ? 'items-end' : 'items-start'}`}>
                                    <div className={`max-w-full min-w-0 overflow-hidden ${imageUrl && !replyPayload ? 'p-1' : 'px-3 py-2.5'} text-[14.5px] leading-[1.45] ${bubbleShapeClass} ${isMe
                                        ? 'bg-[#1daddd] text-white'
                                        : 'bg-white dark:bg-[#2d2d32] text-[#111618] dark:text-gray-100 border border-gray-100 dark:border-gray-700/70'
                                        }`}>
                                        <div className="flex flex-col gap-1.5 min-w-0 max-w-full">
                                            {replyPayload && (
                                                <button
                                                    type="button"
                                                    onClick={() => jumpToMessage(replyPayload.replyToId)}
                                                    className={`w-full max-w-full min-w-0 overflow-hidden text-left flex items-center gap-2 px-2.5 py-1.5 rounded-xl transition-colors ${
                                                        isMe
                                                            ? 'bg-white/15 hover:bg-white/20'
                                                            : 'bg-gray-100/90 dark:bg-gray-800/80 hover:bg-gray-200/70 dark:hover:bg-gray-700/80'
                                                    }`}
                                                >
                                                    <span className={`w-[3px] self-stretch rounded-full shrink-0 ${isMe ? 'bg-white/90' : 'bg-[#1daddd]'}`} />
                                                    <div className="min-w-0 flex-1 overflow-hidden">
                                                        <p className={`text-[11px] font-bold truncate ${isMe ? 'text-white' : 'text-[#1daddd]'}`}>
                                                            {replyPayload.senderName}
                                                        </p>
                                                        <p className={`text-xs truncate ${isMe ? 'text-white/85' : 'text-gray-500 dark:text-gray-400'}`}>
                                                            {replyPayload.snippet}
                                                        </p>
                                                    </div>
                                                </button>
                                            )}

                                            <div className="min-w-0 max-w-full break-words [overflow-wrap:anywhere]">
                                                {voicePayload ? (
                                                    <AudioMessageBubble
                                                        src={voicePayload.url}
                                                        isMe={isMe}
                                                        initialDuration={voicePayload.durationSeconds}
                                                    />
                                                ) : isVideo ? (
                                                    <div className="rounded-xl overflow-hidden my-1 bg-black/20 dark:bg-black/50 shadow-inner max-w-full">
                                                        <video
                                                            src={bodyContent}
                                                            controls
                                                            playsInline
                                                            preload="metadata"
                                                            className="w-full max-h-[340px] lg:max-h-[420px] rounded-xl object-contain bg-black"
                                                        />
                                                    </div>
                                                ) : imageUrl ? (
                                                    <img
                                                        src={imageUrl}
                                                        alt="Photo attachment"
                                                        className="max-w-full max-h-[340px] lg:max-h-[420px] rounded-xl cursor-pointer hover:opacity-95 transition-opacity object-cover my-1"
                                                        onClick={() => setPreviewImageUrl(imageUrl)}
                                                    />
                                                ) : productPayload ? (
                                                    <div className="flex flex-col gap-2">
                                                        <Link
                                                            href={`/marketplace/${productPayload.productId}`}
                                                            className={`flex items-center gap-2.5 p-2 rounded-xl transition-colors ${
                                                                isMe
                                                                    ? 'bg-white/15 hover:bg-white/25'
                                                                    : 'bg-gray-100/90 dark:bg-gray-800/80 hover:bg-gray-200/70 dark:hover:bg-gray-700/80'
                                                            }`}
                                                        >
                                                            {productPayload.imageUrl ? (
                                                                <img
                                                                    src={productPayload.imageUrl}
                                                                    alt={productPayload.title}
                                                                    className="size-11 rounded-lg object-cover shrink-0 bg-gray-200 dark:bg-gray-700"
                                                                />
                                                            ) : (
                                                                <div className="size-11 rounded-lg bg-gray-200 dark:bg-gray-700 flex items-center justify-center shrink-0">
                                                                    <DynamicLucideIcon name="shopping_bag" size={18} className="text-gray-400" />
                                                                </div>
                                                            )}
                                                            <div className="min-w-0 flex-1">
                                                                <p className={`text-xs font-semibold line-clamp-2 ${isMe ? 'text-white' : 'text-gray-900 dark:text-white'}`}>
                                                                    {productPayload.title}
                                                                </p>
                                                                <p className={`text-xs font-bold mt-0.5 ${isMe ? 'text-white/95' : 'text-[#1daddd]'}`}>
                                                                    ₵ {formatPrice(productPayload.price)}
                                                                </p>
                                                            </div>
                                                        </Link>
                                                        {productPayload.caption && (
                                                            <p className="whitespace-pre-wrap">{productPayload.caption}</p>
                                                        )}
                                                    </div>
                                                ) : typeof bodyContent === 'string' && bodyContent.startsWith('http') ? (
                                                    <a
                                                        href={bodyContent}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="flex items-center gap-2 underline break-all py-1"
                                                    >
                                                        <DynamicLucideIcon name="attachment" className="text-[18px]" />
                                                        Attachment
                                                    </a>
                                                ) : (
                                                    typeof bodyContent === 'string' && /^[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{200D}]+$/u.test(bodyContent.trim()) && [...bodyContent.trim()].length <= 6 ? (
                                                        <span className={`block leading-normal ${[...new Intl.Segmenter().segment(bodyContent.trim())].length === 1 ? 'text-[40px]' : 'text-[28px]'
                                                            }`}>
                                                            {bodyContent}
                                                        </span>
                                                    ) : (
                                                        <span className="whitespace-pre-wrap">{bodyContent}</span>
                                                    )
                                                )}
                                            </div>

                                        </div>
                                    </div>
                                    {isLastInGroup && (
                                        <span className="mt-1 px-1 text-[9px] font-medium text-gray-400 dark:text-gray-500 select-none">
                                            {formatTime(msg.created_at)}
                                        </span>
                                    )}
                                </div>

                                {!isMe && (
                                    <button
                                        type="button"
                                        onClick={() => triggerReplyForMessage(msg)}
                                        className="chat-reply-trigger p-1.5 rounded-full text-gray-400 hover:text-[#1daddd] hover:bg-gray-200/70 dark:hover:bg-gray-800 self-center shrink-0"
                                        aria-label="Reply to message"
                                        title="Reply"
                                    >
                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                            <polyline points="9 17 4 12 9 7" />
                                            <path d="M20 18v-2a4 4 0 0 0-4-4H4" />
                                        </svg>
                                    </button>
                                )}
                            </div>
                            </div>
                            </div>
                        </div>
                    );
                })}
                {!isOtherBlocked && isOtherTyping && (
                    <div className="flex items-center mt-2.5 chat-msg-enter">
                        <div className="inline-flex items-center gap-2.5 px-3.5 py-2.5 rounded-[18px] rounded-bl-[4px] bg-white dark:bg-[#2d2d32] border border-gray-100 dark:border-gray-700/70">
                            <span className="flex items-center gap-[5px]">
                                <span className="size-[7px] rounded-full bg-gray-400 dark:bg-gray-400 chat-typing-dot [animation-delay:0ms]" />
                                <span className="size-[7px] rounded-full bg-gray-400 dark:bg-gray-400 chat-typing-dot [animation-delay:120ms]" />
                                <span className="size-[7px] rounded-full bg-gray-400 dark:bg-gray-400 chat-typing-dot [animation-delay:240ms]" />
                            </span>
                            <span className="text-[11px] text-gray-500 dark:text-gray-400">
                                {otherUser?.display_name ? `${otherUser.display_name.split(' ')[0]} is typing` : 'Typing...'}
                            </span>
                        </div>
                    </div>
                )}
                <div ref={messagesEndRef} />
            </main>

            {/* Floating Capsule Composer — matches Android ChatThreadScreen */}
            <footer className="flex-none px-3.5 py-2.5 md:px-6 md:py-3 z-30 relative">
                {isOtherBlocked ? (
                    <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-[18px] bg-white dark:bg-[#2d2d32] border border-gray-200/80 dark:border-gray-700/80 shadow-[0_2px_10px_rgba(0,0,0,0.06)]">
                        <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-300">
                            You blocked this user. Unblock to send messages.
                        </p>
                        <button
                            type="button"
                            onClick={handleUnblockUser}
                            disabled={blockLoading}
                            className="text-xs sm:text-sm font-bold text-[#1daddd] hover:underline shrink-0 disabled:opacity-50"
                        >
                            {blockLoading ? 'Unblocking...' : 'Unblock'}
                        </button>
                    </div>
                ) : isRecording ? (
                    <div className="flex items-center gap-2.5 w-full rounded-[28px] bg-white dark:bg-[#2d2d32] border border-red-500/35 shadow-[0_4px_14px_rgba(0,0,0,0.10)] p-1.5">
                        <button
                            type="button"
                            onClick={cancelRecording}
                            className="size-10 rounded-full bg-red-500/12 text-red-500 hover:bg-red-500/20 flex items-center justify-center shrink-0 transition-transform duration-150 active:scale-[0.93]"
                            aria-label="Cancel recording"
                        >
                            <DynamicLucideIcon name="delete" size={18} />
                        </button>
                        <span className="size-2.5 rounded-full bg-red-500 animate-pulse shrink-0 ml-1" />
                        <span className="text-sm font-medium text-gray-900 dark:text-white flex-1 truncate">
                            Recording
                        </span>
                        <span className="text-sm font-bold text-red-500 tabular-nums pr-1">
                            {formatRecordingTimer(recordingDuration)}
                        </span>
                        <button
                            type="button"
                            onClick={stopAndSendRecording}
                            disabled={uploading}
                            className="size-10 rounded-full bg-[#1daddd] hover:bg-[#159ac6] text-white flex items-center justify-center shrink-0 transition-transform duration-150 active:scale-[0.93] disabled:opacity-50"
                            aria-label="Send voice message"
                        >
                            {uploading ? (
                                <div className="size-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                            ) : (
                                <DynamicLucideIcon name="send" size={18} className="translate-x-[1px]" />
                            )}
                        </button>
                    </div>
                ) : (
                <>
                {/* Emoji Picker Popover */}
                {showEmojiPicker && (
                    <div className="absolute bottom-full left-4 md:left-6 mb-2 p-3 bg-white dark:bg-[#2d2d32] border border-gray-100 dark:border-gray-700/80 rounded-2xl shadow-xl z-20 grid grid-cols-6 gap-2 origin-bottom-left animate-in fade-in zoom-in-95 duration-150">
                        {['😀', '😂', '😍', '👍', '🙏', '🔥', '✨', '💯', '🙌', '🎉', '👋', '❤️'].map(emoji => (
                            <button
                                key={emoji}
                                onClick={() => addEmoji(emoji)}
                                className="text-xl p-1 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-transform duration-100 active:scale-90"
                            >
                                {emoji}
                            </button>
                        ))}
                    </div>
                )}

                <input
                    type="file"
                    ref={fileInputRef}
                    className="hidden"
                    accept="image/*,video/*,audio/*"
                    onChange={handleFileUpload}
                />

                <form
                    onSubmit={handleSendMessage}
                    className={`w-full bg-white dark:bg-[#2d2d32] border border-gray-200/80 dark:border-gray-700/80 shadow-[0_4px_14px_rgba(0,0,0,0.08)] overflow-hidden transition-[border-radius] duration-150 ${
                        replyingTo || attachedProduct ? 'rounded-[22px]' : 'rounded-[28px]'
                    }`}
                >
                    {/* Reply Preview Banner inside floating capsule */}
                    {replyingTo && (
                        <div className="flex items-center gap-2.5 pl-3 pr-2 py-2 border-b border-gray-100 dark:border-gray-700/70">
                            <span className="w-[3px] h-8 rounded-full bg-[#1daddd] shrink-0" />
                            <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold text-[#1daddd] truncate">
                                    Replying to {replyingTo.senderName}
                                </p>
                                <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                                    {replyingTo.snippet}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setReplyingTo(null)}
                                className="size-8 flex items-center justify-center text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-full"
                                aria-label="Cancel reply"
                            >
                                <DynamicLucideIcon name="close" size={16} />
                            </button>
                        </div>
                    )}

                    {/* Pending Attached Product Banner inside floating capsule */}
                    {attachedProduct && (
                        <div className="flex items-center gap-2.5 pl-2.5 pr-2 py-2 border-b border-gray-100 dark:border-gray-700/70">
                            {(attachedProduct.images?.[0] || attachedProduct.image_url) && (
                                <img
                                    src={attachedProduct.images?.[0] || attachedProduct.image_url}
                                    alt={attachedProduct.title}
                                    className="size-11 rounded-[10px] object-cover shrink-0"
                                />
                            )}
                            <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold text-gray-900 dark:text-white truncate">
                                    {attachedProduct.title}
                                </p>
                                <p className="text-xs font-bold text-[#1daddd]">
                                    ₵ {formatPrice(attachedProduct.price)}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setAttachedProduct(null)}
                                className="size-8 flex items-center justify-center text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-full"
                                aria-label="Remove attached item"
                            >
                                <DynamicLucideIcon name="close" size={16} />
                            </button>
                        </div>
                    )}

                    {/* Input Row */}
                    <div className="flex items-end gap-2 p-1.5">
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={uploading}
                            className="size-10 flex items-center justify-center text-gray-500 hover:text-[#1daddd] dark:text-gray-400 dark:hover:text-[#1daddd] bg-gray-100 dark:bg-gray-800 hover:bg-gray-200/80 dark:hover:bg-gray-700 rounded-full shrink-0 transition-colors disabled:opacity-50"
                            aria-label="Send photo"
                        >
                            {uploading ? (
                                <div className="size-4 border-2 border-[#1daddd]/30 border-t-[#1daddd] rounded-full animate-spin" />
                            ) : (
                                <DynamicLucideIcon name="image" size={19} />
                            )}
                        </button>

                        <div className="flex-1 flex items-center min-h-[40px] px-1">
                            <textarea
                                ref={textareaRef}
                                className="w-full bg-transparent border-none text-gray-900 dark:text-white placeholder-gray-400 focus:ring-0 resize-none py-2 max-h-24 text-base md:text-sm leading-relaxed"
                                placeholder={attachedProduct ? 'Add a message about this item...' : 'Message...'}
                                rows="1"
                                value={newMessage}
                                onChange={(e) => handleInputChange(e.target.value)}
                                onFocus={() => setShowEmojiPicker(false)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && !e.shiftKey) {
                                        e.preventDefault();
                                        handleSendMessage(e);
                                    }
                                }}
                            />
                            <button
                                type="button"
                                onClick={() => setShowEmojiPicker(!showEmojiPicker)}
                                className={`p-1.5 transition-colors shrink-0 ${showEmojiPicker ? 'text-[#1daddd]' : 'text-gray-400 hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300'}`}
                                aria-label="Insert emoji"
                            >
                                <DynamicLucideIcon name="sentiment_satisfied" size={19} />
                            </button>
                        </div>

                        {isTyping ? (
                            <button
                                type="submit"
                                disabled={sending || uploading}
                                className="size-10 bg-[#1daddd] hover:bg-[#159ac6] text-white rounded-full shrink-0 flex items-center justify-center transition-transform duration-150 active:scale-[0.93] disabled:opacity-50"
                                aria-label="Send message"
                            >
                                {sending || uploading ? (
                                    <div className="size-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                ) : (
                                    <DynamicLucideIcon name="send" size={18} className="translate-x-[1px]" />
                                )}
                            </button>
                        ) : (
                            <button
                                type="button"
                                onClick={startRecording}
                                disabled={uploading || sending}
                                className="size-10 bg-[#1daddd] hover:bg-[#159ac6] text-white rounded-full shrink-0 flex items-center justify-center transition-transform duration-150 active:scale-[0.93] disabled:opacity-50"
                                aria-label="Record voice message"
                            >
                                {uploading ? (
                                    <div className="size-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                ) : (
                                    <DynamicLucideIcon name="mic" size={19} />
                                )}
                            </button>
                        )}
                    </div>
                </form>
                </>
                )}
            </footer>

            {/* Block User Confirmation Modal */}
            {showBlockModal && otherUser?.id && (
                <div
                    className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
                    onClick={() => setShowBlockModal(false)}
                >
                    <div
                        className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#232628] border border-gray-100 dark:border-gray-800 p-5 shadow-2xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <h3 className="text-base font-bold text-gray-900 dark:text-white">
                            Block {otherUser.display_name || 'User'}?
                        </h3>
                        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400 leading-relaxed">
                            Blocked users can no longer message you, follow you, or send you chat notifications. You can unblock them anytime.
                        </p>
                        <div className="mt-5 flex items-center justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setShowBlockModal(false)}
                                className="px-4 py-2 rounded-xl text-sm font-semibold text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={handleBlockUser}
                                disabled={blockLoading}
                                className="px-4 py-2 rounded-xl text-sm font-bold bg-red-600 hover:bg-red-700 text-white transition-colors disabled:opacity-50"
                            >
                                {blockLoading ? 'Blocking...' : 'Block User'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <ChatImageLightbox
                imageUrl={previewImageUrl}
                senderName={otherUser?.display_name || 'Photo'}
                onClose={() => setPreviewImageUrl(null)}
            />

            <ReportModal 
                isOpen={showReportModal}
                onClose={() => setShowReportModal(false)}
                reportedUserId={otherUser?.id}
                targetName={otherUser?.display_name}
            />
        </div>
    );
}
