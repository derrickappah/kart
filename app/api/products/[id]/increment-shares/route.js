import { NextResponse } from 'next/server';
import { isValidUuid } from '@/lib/pagination';
import { enforceRateLimit } from '@/lib/rateLimit';
import { bufferProductShare } from '@/lib/counters';

export async function POST(request, { params }) {
  try {
    const { id } = await params;
    if (!isValidUuid(id)) {
      return NextResponse.json({ error: 'Invalid product ID' }, { status: 400 });
    }

    const rl = await enforceRateLimit(request, 'counter');
    if (!rl.allowed) return rl.response;

    await bufferProductShare(id);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Share increment error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
