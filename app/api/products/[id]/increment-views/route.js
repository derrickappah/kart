import { NextResponse } from 'next/server';
import { isValidUuid } from '@/lib/pagination';
import { enforceRateLimit, getClientIp } from '@/lib/rateLimit';
import { bufferProductView } from '@/lib/counters';

export async function POST(request, { params }) {
  try {
    const { id } = await params;
    if (!isValidUuid(id)) {
      return NextResponse.json({ error: 'Invalid product ID' }, { status: 400 });
    }

    const rl = await enforceRateLimit(request, 'counter');
    if (!rl.allowed) return rl.response;

    const ip = getClientIp(request);
    const viewerKey = ip !== 'unknown' ? ip : null;
    await bufferProductView(id, viewerKey);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('View increment error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
