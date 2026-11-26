import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { createNotification } from '@/lib/notifications';
import { isBlockedBetween } from '@/lib/userBlocks';
import { isValidUuid } from '@/lib/pagination';
import { enforceRateLimit } from '@/lib/rateLimit';
import { invalidateProfileCache } from '@/lib/cache';

export async function POST(request) {
  try {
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

    const { followingId } = body || {};
    if (!followingId || !isValidUuid(followingId)) {
      return NextResponse.json({ error: 'Valid followingId is required' }, { status: 400 });
    }

    if (userId === followingId) {
      return NextResponse.json({ error: 'You cannot follow yourself' }, { status: 400 });
    }

    const adminSupabase = createServiceRoleClient();
    const blocked = await isBlockedBetween(adminSupabase, userId, followingId);
    if (blocked) {
      return NextResponse.json({ error: 'You cannot follow this user.' }, { status: 403 });
    }

    const { data: existingFollow, error: checkError } = await supabase
      .from('follows')
      .select('id')
      .eq('follower_id', userId)
      .eq('following_id', followingId)
      .maybeSingle();

    if (checkError) {
      return NextResponse.json({ error: 'Database query failed' }, { status: 500 });
    }

    let isFollowing = false;
    if (existingFollow) {
      const { error: deleteError } = await supabase
        .from('follows')
        .delete()
        .eq('follower_id', userId)
        .eq('following_id', followingId);

      if (deleteError) {
        return NextResponse.json({ error: 'Failed to unfollow' }, { status: 500 });
      }
      isFollowing = false;
    } else {
      const { error: insertError } = await supabase
        .from('follows')
        .insert({
          follower_id: userId,
          following_id: followingId,
        });

      if (insertError) {
        if (insertError.code === '23505') {
          isFollowing = true;
        } else {
          return NextResponse.json({ error: 'Failed to follow user' }, { status: 500 });
        }
      } else {
        isFollowing = true;
        try {
          const { data: followerProfile } = await adminSupabase
            .from('profiles')
            .select('display_name, username, avatar_url')
            .eq('id', userId)
            .maybeSingle();

          const followerName = followerProfile?.username || followerProfile?.display_name || 'Someone';
          await createNotification(adminSupabase, {
            userId: followingId,
            type: 'follow',
            title: 'New Follower',
            message: `${followerName} started following you.`,
            options: {
              senderId: userId,
              icon: followerProfile?.avatar_url || '/icon.png',
              avatarUrl: followerProfile?.avatar_url,
              url: `/profile/${userId}`,
            },
          });
        } catch (notifyErr) {
          console.error('Failed to create follow notification:', notifyErr);
        }
      }
    }

    const [{ data: targetProfile }] = await Promise.all([
      adminSupabase
        .from('profiles')
        .select('followers_count')
        .eq('id', followingId)
        .maybeSingle(),
      invalidateProfileCache(followingId),
      invalidateProfileCache(userId),
    ]);

    let followerCount = targetProfile?.followers_count;
    if (followerCount === undefined || followerCount === null) {
      const { count } = await adminSupabase
        .from('follows')
        .select('id', { count: 'exact', head: true })
        .eq('following_id', followingId);
      followerCount = count || 0;
    }

    return NextResponse.json({
      success: true,
      isFollowing,
      followerCount,
      message: isFollowing ? 'Followed successfully' : 'Unfollowed successfully',
    });
  } catch (error) {
    console.error('Follow toggle route error:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
