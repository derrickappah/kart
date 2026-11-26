import http from 'http';
import crypto from 'crypto';
import { WebSocketServer, WebSocket } from 'ws';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const PORT = Number(process.env.PORT || 8080);
const REDIS_URL = process.env.REDIS_URL || process.env.UPSTASH_REDIS_TCP_URL || 'redis://127.0.0.1:6379';
const DATABASE_URL = process.env.DATABASE_READ_REPLICA_URL || process.env.DATABASE_URL || '';
const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_JWT_SECRET = process.env.SUPABASE_JWT_SECRET || '';
const PRESENCE_TTL_SECONDS = 45;
const MAX_ROOMS_PER_SOCKET = Number(process.env.MAX_ROOMS_PER_SOCKET || 50);
const MAX_CONNECTIONS = Number(process.env.MAX_CONNECTIONS || 50000);
const MAX_BUFFERED_BYTES = 262144; // 256 KB slow-consumer cap
const HEARTBEAT_TIMEOUT_MS = 65000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const metrics = {
  connectionsAccepted: 0,
  authFailures: 0,
  messagesIn: 0,
  messagesOut: 0,
  slowConsumersDropped: 0,
};

let shuttingDown = false;

const redisPub = new Redis(REDIS_URL, {
  maxRetriesPerRequest: 2,
  enableReadyCheck: true,
  lazyConnect: true,
});

const redisSub = new Redis(REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
  lazyConnect: true,
});

const dbPool = DATABASE_URL
  ? new Pool({
      connectionString: DATABASE_URL,
      max: Number(process.env.PG_POOL_MAX || 10),
      idleTimeoutMillis: 20000,
      connectionTimeoutMillis: 5000,
      ssl: DATABASE_URL.includes('sslmode=disable') ? false : { rejectUnauthorized: false },
    })
  : null;

const remoteJwks = SUPABASE_URL
  ? createRemoteJWKSet(new URL(`${SUPABASE_URL}/auth/v1/.well-known/jwks.json`))
  : null;

// Short-lived in-memory LRU-style cache of (convId:userId) -> boolean (5m TTL)
const convMembershipCache = new Map();

// Reference-counted Redis Pub/Sub rooms: redisChannel -> Set<WebSocket>
const roomSockets = new Map();

function mapClientChannelToRedis(clientChannel) {
  if (typeof clientChannel !== 'string') return null;
  if (clientChannel.startsWith('conv:')) {
    const id = clientChannel.slice(5);
    return UUID_RE.test(id) ? { kind: 'conv', id, redisChannel: `ws:conv:${id}` } : null;
  }
  if (clientChannel.startsWith('user:')) {
    const id = clientChannel.slice(5);
    return UUID_RE.test(id) ? { kind: 'user', id, redisChannel: `ws:user:${id}` } : null;
  }
  return null;
}

async function verifyJwt(token) {
  if (typeof token !== 'string' || token.length < 16 || token.length > 8192) {
    throw new Error('Invalid token');
  }

  // Prefer symmetric HS256 secret if configured, else JWKS ES256/RS256
  if (SUPABASE_JWT_SECRET) {
    try {
      const secret = new TextEncoder().encode(SUPABASE_JWT_SECRET);
      const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });
      if (payload?.sub) return payload;
    } catch {
      if (!remoteJwks) throw new Error('JWT signature verification failed');
    }
  }

  if (remoteJwks) {
    const { payload } = await jwtVerify(token, remoteJwks);
    if (payload?.sub) return payload;
  }

  throw new Error('No JWT verifier configured');
}

async function isConversationMember(conversationId, userId) {
  const cacheKey = `${conversationId}:${userId}`;
  const cached = convMembershipCache.get(cacheKey);
  const now = Date.now();
  if (cached && cached.expiresAt > now) {
    return cached.allowed;
  }

  let allowed = false;
  if (dbPool) {
    const { rows } = await dbPool.query({
      text: 'SELECT 1 FROM public.conversations WHERE id = $1::uuid AND $2::uuid = ANY(participants) LIMIT 1',
      values: [conversationId, userId],
      name: undefined,
    });
    allowed = rows.length > 0;
  } else if (SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/conversations?id=eq.${encodeURIComponent(conversationId)}&select=participants`,
      {
        headers: {
          apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
        },
        signal: AbortSignal.timeout(3000),
      }
    );
    if (res.ok) {
      const rows = await res.json();
      allowed = Array.isArray(rows?.[0]?.participants) && rows[0].participants.includes(userId);
    }
  }

  if (convMembershipCache.size > 100000) {
    convMembershipCache.clear();
  }
  convMembershipCache.set(cacheKey, { allowed, expiresAt: now + (allowed ? 300_000 : 15_000) });
  return allowed;
}

async function subscribeSocketToChannel(ws, clientChannel) {
  const mapped = mapClientChannelToRedis(clientChannel);
  if (!mapped) return false;
  if (ws.subscribedChannels.size >= MAX_ROOMS_PER_SOCKET) return false;

  if (mapped.kind === 'user' && mapped.id !== ws.userId) {
    return false;
  }

  if (mapped.kind === 'conv') {
    const member = await isConversationMember(mapped.id, ws.userId).catch(() => false);
    if (!member) return false;
  }

  const { redisChannel } = mapped;
  let peers = roomSockets.get(redisChannel);
  if (!peers) {
    peers = new Set();
    roomSockets.set(redisChannel, peers);
    await redisSub.subscribe(redisChannel);
  }
  peers.add(ws);
  ws.subscribedChannels.add(redisChannel);
  return true;
}

async function unsubscribeSocketFromRedisChannel(ws, redisChannel) {
  const peers = roomSockets.get(redisChannel);
  if (peers) {
    peers.delete(ws);
    if (peers.size === 0) {
      roomSockets.delete(redisChannel);
      await redisSub.unsubscribe(redisChannel).catch(() => {});
    }
  }
  ws.subscribedChannels.delete(redisChannel);
}

async function cleanupSocket(ws) {
  const channels = [...ws.subscribedChannels];
  for (const ch of channels) {
    await unsubscribeSocketFromRedisChannel(ws, ch);
  }
}

function safeSend(ws, payloadText) {
  if (ws.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
    metrics.slowConsumersDropped += 1;
    try {
      ws.close(4008, 'Slow consumer backpressure limit exceeded');
    } catch {}
    return;
  }
  ws.send(payloadText);
  metrics.messagesOut += 1;
}

async function refreshPresence(userId) {
  if (!userId) return;
  try {
    await redisPub.set(`online:${userId}`, String(Date.now()), 'EX', PRESENCE_TTL_SECONDS);
  } catch {}
}

redisSub.on('message', (redisChannel, rawMessage) => {
  const peers = roomSockets.get(redisChannel);
  if (!peers || peers.size === 0) return;

  let frame = rawMessage;
  try {
    const parsed = JSON.parse(rawMessage);
    if (!parsed.type && parsed.event) {
      parsed.type = parsed.event;
      frame = JSON.stringify(parsed);
    }
  } catch {
    return;
  }

  for (const client of peers) {
    safeSend(client, frame);
  }
});

const server = http.createServer((req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, podId: process.env.HOSTNAME || 'local' }));
    return;
  }

  if (req.url === '/readyz') {
    const ready = !shuttingDown && redisPub.status === 'ready' && redisSub.status === 'ready';
    res.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ready, redisPub: redisPub.status, redisSub: redisSub.status }));
    return;
  }

  if (req.url === '/metrics') {
    const lines = [
      '# HELP kart_ws_active_connections Current active WebSocket connections',
      '# TYPE kart_ws_active_connections gauge',
      `kart_ws_active_connections ${wss.clients.size}`,
      '# HELP kart_ws_active_rooms Current reference-counted Redis Pub/Sub rooms on this pod',
      '# TYPE kart_ws_active_rooms gauge',
      `kart_ws_active_rooms ${roomSockets.size}`,
      '# HELP kart_ws_auth_failures_total Failed WebSocket auth attempts',
      '# TYPE kart_ws_auth_failures_total counter',
      `kart_ws_auth_failures_total ${metrics.authFailures}`,
      '# HELP kart_ws_messages_in_total Incoming client frames',
      '# TYPE kart_ws_messages_in_total counter',
      `kart_ws_messages_in_total ${metrics.messagesIn}`,
      '# HELP kart_ws_messages_out_total Outgoing frames broadcast to clients',
      '# TYPE kart_ws_messages_out_total counter',
      `kart_ws_messages_out_total ${metrics.messagesOut}`,
      '# HELP kart_ws_slow_consumers_dropped_total Slow sockets disconnected due to backpressure',
      '# TYPE kart_ws_slow_consumers_dropped_total counter',
      `kart_ws_slow_consumers_dropped_total ${metrics.slowConsumersDropped}`,
    ].join('\n');
    res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4' });
    res.end(lines + '\n');
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

const wss = new WebSocketServer({
  server,
  maxPayload: 32 * 1024, // 32 KB max control/typing frame
});

wss.on('connection', (ws) => {
  if (shuttingDown || wss.clients.size > MAX_CONNECTIONS) {
    ws.close(1013, 'Server busy');
    return;
  }

  metrics.connectionsAccepted += 1;
  ws.id = crypto.randomUUID();
  ws.userId = null;
  ws.lastSeenAt = Date.now();
  ws.subscribedChannels = new Set();

  const authTimeout = setTimeout(() => {
    if (!ws.userId) {
      metrics.authFailures += 1;
      ws.close(4001, 'Auth timeout');
    }
  }, 8000);

  ws.on('message', async (raw) => {
    metrics.messagesIn += 1;
    ws.lastSeenAt = Date.now();

    let msg;
    try {
      msg = JSON.parse(raw.toString('utf8'));
    } catch {
      return;
    }

    if (msg?.type === 'auth') {
      try {
        const claims = await verifyJwt(msg.token);
        clearTimeout(authTimeout);
        ws.userId = claims.sub;
        await refreshPresence(ws.userId);
        await subscribeSocketToChannel(ws, `user:${ws.userId}`);
        safeSend(ws, JSON.stringify({ type: 'auth_ok', userId: ws.userId, ts: Date.now() }));
      } catch {
        metrics.authFailures += 1;
        ws.close(4003, 'Unauthorized');
      }
      return;
    }

    if (!ws.userId) {
      ws.close(4001, 'Authenticate first');
      return;
    }

    if (msg?.type === 'ping') {
      await refreshPresence(ws.userId);
      safeSend(ws, JSON.stringify({ type: 'pong', ts: Date.now() }));
      return;
    }

    if (msg?.type === 'subscribe' && typeof msg.channel === 'string') {
      const ok = await subscribeSocketToChannel(ws, msg.channel);
      safeSend(ws, JSON.stringify({ type: 'subscribed', channel: msg.channel, ok }));
      return;
    }

    if (msg?.type === 'unsubscribe' && typeof msg.channel === 'string') {
      const mapped = mapClientChannelToRedis(msg.channel);
      if (mapped) {
        await unsubscribeSocketFromRedisChannel(ws, mapped.redisChannel);
      }
      return;
    }

    if (msg?.type === 'typing' && UUID_RE.test(msg.conversationId || '')) {
      const redisChannel = `ws:conv:${msg.conversationId}`;
      if (!ws.subscribedChannels.has(redisChannel)) return;
      await redisPub.publish(
        redisChannel,
        JSON.stringify({
          type: 'typing',
          channel: redisChannel,
          event: 'typing',
          data: {
            conversationId: msg.conversationId,
            userId: ws.userId,
            isTyping: Boolean(msg.isTyping),
          },
          ts: Date.now(),
        })
      );
    }
  });

  ws.on('close', () => {
    clearTimeout(authTimeout);
    void cleanupSocket(ws);
  });

  ws.on('error', () => {
    clearTimeout(authTimeout);
    void cleanupSocket(ws);
  });
});

// Sweep stale idle sockets every 30s
const sweepTimer = setInterval(() => {
  const cutoff = Date.now() - HEARTBEAT_TIMEOUT_MS;
  for (const ws of wss.clients) {
    if (ws.lastSeenAt < cutoff) {
      try {
        ws.terminate();
      } catch {}
    }
  }
}, 30000);

async function start() {
  await Promise.all([redisPub.connect(), redisSub.connect()]);
  server.listen(PORT, () => {
    console.log(JSON.stringify({ service: 'kart-chat-ws', status: 'listening', port: PORT }));
  });
}

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(sweepTimer);
  console.log(JSON.stringify({ service: 'kart-chat-ws', status: 'draining', signal }));

  for (const ws of wss.clients) {
    try {
      ws.close(1001, 'Server shutting down');
    } catch {}
  }

  server.close(async () => {
    await Promise.allSettled([
      redisSub.quit(),
      redisPub.quit(),
      dbPool ? dbPool.end() : Promise.resolve(),
    ]);
    process.exit(0);
  });

  setTimeout(() => process.exit(0), 10000).unref();
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

start().catch((err) => {
  console.error('[kart-chat-ws] Fatal startup error:', err);
  process.exit(1);
});
