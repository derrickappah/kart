import { NextResponse } from 'next/server';
import { createClient, getAuthUserId } from '@/utils/supabase/server';
import { enforceRateLimit } from '@/lib/rateLimit';
import { getBatchPresence, touchUserPresence } from '@/lib/presence';
import { isValidUuid } from '@/lib/pagination';

export async function GET(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(request, 'presence', { userId });
    if (!rl.allowed) return rl.response;

    const { searchParams } = new URL(request.url);
    const rawIds = searchParams.get('userIds') || '';
    const requestedIds = rawIds
      .split(',')
      .map((s) => s.trim())
      .filter(isValidUuid)
      .slice(0, 40);

    const presence = await getBatchPresence(requestedIds);
    return NextResponse.json(
      { presence },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('[API GET /presence] Error:', err?.message || err);
    return NextResponse.json({ error: 'Failed to query presence' }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(request, 'presence', { userId });
    if (!rl.allowed) return rl.response;

    await touchUserPresence(userId);
    return NextResponse.json(
      { ok: true, ttlSeconds: 45 },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('[API POST /presence] Error:', err?.message || err);
    return NextResponse.json({ error: 'Failed to update presence' }, { status: 500 });
  }
}
