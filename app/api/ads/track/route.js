import { NextResponse } from 'next/server';
import { isValidUuid } from '@/lib/pagination';
import { enforceRateLimit, getClientIp } from '@/lib/rateLimit';
import { bufferAdEvent } from '@/lib/counters';

export async function POST(request) {
  try {
    const rl = await enforceRateLimit(request, 'counter');
    if (!rl.allowed) return rl.response;

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { advertisementId, eventType } = body || {};
    if (!advertisementId || !isValidUuid(advertisementId) || !eventType) {
      return NextResponse.json({ error: 'Missing or invalid fields' }, { status: 400 });
    }

    if (!['view', 'click'].includes(eventType)) {
      return NextResponse.json({ error: 'Invalid event type' }, { status: 400 });
    }

    const ip = getClientIp(request);
    await bufferAdEvent(advertisementId, eventType, ip !== 'unknown' ? ip : null);

    return NextResponse.json({ message: 'Event tracked successfully' });
  } catch (error) {
    console.error('Track ad event error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
