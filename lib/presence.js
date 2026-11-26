import redis from './redis.js';
import { isValidUuid } from './pagination.js';

const PRESENCE_TTL_SEC = 45;
const LAST_SEEN_TTL_SEC = 7 * 24 * 60 * 60;
const MAX_BATCH_PEERS = 40;
const memoryPresence = new Map(); // userId -> { expiresAt, lastSeen }

export async function touchUserPresence(userId) {
  if (!isValidUuid(userId)) return false;
  const nowIso = new Date().toISOString();
  memoryPresence.set(userId, {
    expiresAt: Date.now() + PRESENCE_TTL_SEC * 1000,
    lastSeen: nowIso,
  });

  if (!redis) return true;
  try {
    const pipeline = redis.pipeline();
    pipeline.set(`online:${userId}`, '1', { ex: PRESENCE_TTL_SEC });
    pipeline.set(`last_seen:${userId}`, nowIso, { ex: LAST_SEEN_TTL_SEC });
    await pipeline.exec();
    return true;
  } catch {
    return false;
  }
}

/**
 * Queries online/last-seen presence ONLY for the visible inbox peers (max 40).
 */
export async function getBatchPresence(userIds = []) {
  const uniqueIds = [...new Set((Array.isArray(userIds) ? userIds : []).filter(isValidUuid))].slice(0, MAX_BATCH_PEERS);
  if (uniqueIds.length === 0) return {};

  const out = {};
  if (!redis) {
    const now = Date.now();
    for (const id of uniqueIds) {
      const entry = memoryPresence.get(id);
      out[id] = {
        online: Boolean(entry && entry.expiresAt > now),
        lastSeen: entry?.lastSeen || null,
      };
    }
    return out;
  }

  try {
    const onlineKeys = uniqueIds.map((id) => `online:${id}`);
    const lastSeenKeys = uniqueIds.map((id) => `last_seen:${id}`);
    const [onlineVals, lastSeenVals] = await Promise.all([
      redis.mget(...onlineKeys),
      redis.mget(...lastSeenKeys),
    ]);

    for (let i = 0; i < uniqueIds.length; i++) {
      const id = uniqueIds[i];
      out[id] = {
        online: onlineVals?.[i] === '1' || onlineVals?.[i] === 1 || onlineVals?.[i] === true,
        lastSeen: lastSeenVals?.[i] || null,
      };
    }
    return out;
  } catch {
    for (const id of uniqueIds) {
      out[id] = { online: false, lastSeen: null };
    }
    return out;
  }
}
