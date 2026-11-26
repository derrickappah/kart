import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { verifyTransaction } from '@/lib/paystack';
import { invalidateProductCaches } from '@/lib/cache';
import { isValidUuid } from '@/lib/pagination';

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { adId, reference } = body || {};
    if (!adId || !isValidUuid(adId) || !reference || typeof reference !== 'string') {
      return NextResponse.json({ error: 'Valid Ad ID and reference are required' }, { status: 400 });
    }

    const cleanRef = reference.trim();
    const adminSupabase = createServiceRoleClient();

    const { data: ad, error: adError } = await adminSupabase
      .from('advertisements')
      .select('*')
      .eq('id', adId)
      .eq('seller_id', userId)
      .maybeSingle();

    if (adError || !ad) {
      return NextResponse.json({ error: 'Advertisement not found' }, { status: 404 });
    }

    if (ad.status === 'Active') {
      return NextResponse.json({ success: true, message: 'Advertisement already active' });
    }

    const verification = await verifyTransaction(cleanRef);
    if (verification?.data?.status !== 'success') {
      return NextResponse.json({ success: false, message: 'Payment not successful' });
    }

    const paidCurrency = (verification.data.currency || '').toUpperCase();
    if (paidCurrency !== 'GHS') {
      return NextResponse.json({ error: 'Payment currency must be GHS' }, { status: 400 });
    }

    const paidAmountGHS = Number(verification.data.amount || 0) / 100;
    const expectedCost = parseFloat(ad.cost);
    if (Math.abs(paidAmountGHS - expectedCost) > 0.01) {
      return NextResponse.json({ error: 'Payment amount does not match promotion cost' }, { status: 400 });
    }

    if (!cleanRef.startsWith(`ad_${adId}_`)) {
      return NextResponse.json({ error: 'Invalid reference format' }, { status: 400 });
    }

    let metadata = verification.data.metadata || {};
    if (typeof metadata === 'string') {
      try {
        metadata = JSON.parse(metadata);
      } catch {
        metadata = {};
      }
    }

    const metaAdId = metadata.advertisement_id != null ? String(metadata.advertisement_id) : null;
    if (!metaAdId || metaAdId !== String(adId) || metadata.type !== 'promotion') {
      return NextResponse.json({ error: 'Payment reference mismatch' }, { status: 400 });
    }

    const durationHours =
      (new Date(ad.end_date).getTime() - new Date(ad.start_date).getTime()) / (1000 * 60 * 60) || 24;

    const { data: existingActiveAd } = await adminSupabase
      .from('advertisements')
      .select('end_date')
      .eq('product_id', ad.product_id)
      .eq('ad_type', ad.ad_type)
      .eq('status', 'Active')
      .neq('id', adId)
      .gte('end_date', new Date().toISOString())
      .order('end_date', { ascending: false })
      .limit(1)
      .maybeSingle();

    const baseDate = existingActiveAd ? new Date(existingActiveAd.end_date) : new Date();
    const newStartDate = baseDate;
    const newEndDate = new Date(newStartDate.getTime() + durationHours * 60 * 60 * 1000);

    const { data: updatedAd, error: updateAdError } = await adminSupabase
      .from('advertisements')
      .update({
        status: 'Active',
        start_date: newStartDate.toISOString(),
        end_date: newEndDate.toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', adId)
      .eq('status', 'Paused')
      .select('id')
      .maybeSingle();

    if (updateAdError) throw updateAdError;

    if (!updatedAd) {
      return NextResponse.json({ success: true, message: 'Advertisement already active' });
    }

    const productUpdates = {};
    if (ad.ad_type === 'Featured') {
      productUpdates.is_featured = true;
    } else if (ad.ad_type === 'Boost') {
      productUpdates.is_boosted = true;
      productUpdates.boost_expires_at = newEndDate.toISOString();
    }

    if (Object.keys(productUpdates).length > 0) {
      const { error: updateProdError } = await adminSupabase
        .from('products')
        .update(productUpdates)
        .eq('id', ad.product_id);
      if (updateProdError) throw updateProdError;
    }

    await Promise.allSettled([
      invalidateProductCaches([ad.product_id]),
      adminSupabase.from('notifications').insert({
        user_id: userId,
        type: 'PromotionActivated',
        title: 'Promotion Activated!',
        message: `Your "${ad.ad_type}" promotion for your listing has been activated successfully.`,
      }),
    ]);

    return NextResponse.json({ success: true, message: 'Promotion activated successfully' });
  } catch (error) {
    console.error('[PromoVerify] Unexpected error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
