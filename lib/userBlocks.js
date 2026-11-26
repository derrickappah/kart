import { isValidUuid } from './pagination.js';

/**
 * Helper utilities for checking user_blocks relationships safely without PostgREST injection.
 */
export async function isBlockedBetween(adminSupabase, userIdA, userIdB) {
  if (!userIdA || !userIdB || userIdA === userIdB) return false;
  if (!isValidUuid(userIdA) || !isValidUuid(userIdB)) {
    throw new Error('Invalid user identifier');
  }

  const { data, error } = await adminSupabase
    .from('user_blocks')
    .select('id')
    .or(
      `and(blocker_id.eq.${userIdA},blocked_id.eq.${userIdB}),and(blocker_id.eq.${userIdB},blocked_id.eq.${userIdA})`
    )
    .limit(1);

  if (error) {
    if (error.code === '42P01') {
      console.warn('[UserBlocks] user_blocks table does not exist yet:', error.message);
      return false;
    }
    console.error('[UserBlocks] Error checking block status:', error);
    throw error;
  }

  return Array.isArray(data) && data.length > 0;
}

export async function hasUserBlocked(adminSupabase, blockerId, blockedId) {
  if (!blockerId || !blockedId || blockerId === blockedId) return false;
  if (!isValidUuid(blockerId) || !isValidUuid(blockedId)) {
    throw new Error('Invalid user identifier');
  }

  const { data, error } = await adminSupabase
    .from('user_blocks')
    .select('id')
    .eq('blocker_id', blockerId)
    .eq('blocked_id', blockedId)
    .maybeSingle();

  if (error) {
    if (error.code === '42P01') {
      return false;
    }
    console.error('[UserBlocks] Error checking directional block:', error);
    throw error;
  }

  return Boolean(data);
}
