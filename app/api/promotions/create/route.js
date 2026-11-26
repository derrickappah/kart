import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { initializePayment } from '@/lib/paystack';
import { enforceRateLimit } from '@/lib/rateLimit';
import { withIdempotency } from '@/lib/idempotency';
import { isValidUuid } from '@/lib/pagination';
import { invalidateProductCaches } from '@/lib/cache';

const TIER_MAP = {
  daily: { adType: 'Boost', settingKey: 'promo_daily_price', fallbackPrice: 5, hours: 24 },
  weekly: { adType: 'Boost', settingKey: 'promo_weekly_price', fallbackPrice: 25, hours: 7 * 24 },
  featured: { adType: 'Featured', settingKey: 'promo_featured_price', fallbackPrice: 50, hours: 30 * 24 },
};

export async function POST(request) {
  try {
    const supabase = await createClient(request);
    const userId = await getAuthUserId(supabase);

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await enforceRateLimit(request, 'checkout', { userId });
    if (!rl.allowed) return rl.response;

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { productId, tierId, amount, isApp } = body || {};
    if (!productId || !isValidUuid(productId) || !tierId || amount === undefined || amount === null) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const tierConfig = TIER_MAP[String(tierId).trim()];
    if (!tierConfig) {
      return NextResponse.json({ error: 'Invalid tier ID' }, { status: 400 });
    }

    const submittedAmount = parseFloat(amount);
    if (!Number.isFinite(submittedAmount) || submittedAmount < 0) {
      return NextResponse.json({ error: 'Invalid promotion amount' }, { status: 400 });
    }

    const adminSupabase = createServiceRoleClient();
    const canonicalAdType = tierConfig.adType;

    return withIdempotency({
      request,
      adminSupabase,
      scope: 'promotions:create',
      userId,
      payload: { productId, tierId, amount: submittedAmount, isApp: Boolean(isApp) },
      handler: async () => {
        const { data: product, error: productError } = await adminSupabase
          .from('products')
          .select('id, seller_id, status')
          .eq('id', productId)
          .maybeSingle();

        if (productError || !product) {
          return NextResponse.json({ error: 'Product not found' }, { status: 404 });
        }
        if (product.seller_id !== userId) {
          return NextResponse.json({ error: 'Unauthorized: You do not own this product' }, { status: 403 });
        }
        if (product.status?.toLowerCase() !== 'active') {
          return NextResponse.json({ error: 'Only active listings can be promoted' }, { status: 400 });
        }

        const { data: promoSettings } = await adminSupabase
          .from('platform_settings')
          .select('key, value')
          .eq('category', 'promotion')
          .limit(20);

        const pricing = {};
        for (const s of promoSettings || []) {
          pricing[s.key] = typeof s.value === 'number' ? s.value : parseFloat(s.value);
        }

        const expectedPriceRaw = pricing[tierConfig.settingKey];
        const expectedPrice =
          Number.isFinite(expectedPriceRaw) && expectedPriceRaw >= 0
            ? expectedPriceRaw
            : tierConfig.fallbackPrice;

        if (Math.abs(submittedAmount - expectedPrice) > 0.01) {
          return NextResponse.json(
            { error: `Price mismatch. Expected ₵${expectedPrice.toFixed(2)}.` },
            { status: 400 }
          );
        }

        const { data: activeAd } = await adminSupabase
          .from('advertisements')
          .select('end_date')
          .eq('product_id', productId)
          .eq('ad_type', canonicalAdType)
          .eq('status', 'Active')
          .order('end_date', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (expectedPrice === 0 && activeAd && new Date(activeAd.end_date) > new Date()) {
          return NextResponse.json(
            { error: 'This listing already has an active free promotion.' },
            { status: 409 }
          );
        }

        const baseDate = activeAd
          ? new Date(Math.max(Date.now(), new Date(activeAd.end_date).getTime()))
          : new Date();
        const startDate = baseDate;
        const endDate = new Date(startDate.getTime() + tierConfig.hours * 3_600_000);

        if (expectedPrice === 0) {
          const { data: advertisement, error: adError } = await adminSupabase
            .from('advertisements')
            .insert({
              product_id: productId,
              seller_id: userId,
              ad_type: canonicalAdType,
              status: 'Active',
              start_date: startDate.toISOString(),
              end_date: endDate.toISOString(),
              cost: 0,
            })
            .select()
            .single();

          if (adError) {
            return NextResponse.json({ error: 'Failed to create advertisement' }, { status: 500 });
          }

          const productUpdates =
            canonicalAdType === 'Featured'
              ? { is_featured: true }
              : { is_boosted: true, boost_expires_at: endDate.toISOString() };

          await adminSupabase.from('products').update(productUpdates).eq('id', productId);
          await adminSupabase.from('notifications').insert({
            user_id: userId,
            type: 'PromotionActivated',
            title: 'Promotion Activated!',
            message: `Your "${canonicalAdType}" promotion has been activated successfully (Free Promotion).`,
          });

          await invalidateProductCaches([productId]);

          return NextResponse.json({
            success: true,
            redirect_to_success: true,
            adId: advertisement.id,
            productId,
          });
        }

        const { data: advertisement, error: adError } = await adminSupabase
          .from('advertisements')
          .insert({
            product_id: productId,
            seller_id: userId,
            ad_type: canonicalAdType,
            status: 'Paused',
            start_date: startDate.toISOString(),
            end_date: endDate.toISOString(),
            cost: expectedPrice,
          })
          .select()
          .single();

        if (adError) {
          return NextResponse.json({ error: 'Failed to create advertisement' }, { status: 500 });
        }

        const { data: profile } = await adminSupabase
          .from('profiles')
          .select('email')
          .eq('id', userId)
          .maybeSingle();

        const { data: authUser } = !profile?.email
          ? await adminSupabase.auth.admin.getUserById(userId)
          : { data: null };

        const customerEmail = profile?.email || authUser?.user?.email;
        if (!customerEmail) {
          await adminSupabase.from('advertisements').delete().eq('id', advertisement.id);
          return NextResponse.json({ error: 'Email is required for payment' }, { status: 400 });
        }

        const reference = `ad_${advertisement.id}_${crypto.randomBytes(4).toString('hex')}`;
        const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || request.headers.get('origin') || 'https://www.kart.cx').replace(/\/+$/, '');

        try {
          const paymentData = await initializePayment({
            amount: expectedPrice,
            email: customerEmail,
            reference,
            callback_url: isApp
              ? `${baseUrl}/api/payment-redirect?path=checkout-success&adId=${advertisement.id}&productId=${productId}`
              : `${baseUrl}/dashboard/seller/listings/promote/success?adId=${advertisement.id}&productId=${productId}`,
            metadata: {
              advertisement_id: advertisement.id,
              product_id: productId,
              user_id: userId,
              tier_id: tierId,
              duration_hours: tierConfig.hours,
              type: 'promotion',
            },
          });

          return NextResponse.json({
            success: true,
            authorization_url: paymentData.data.authorization_url,
            reference,
          });
        } catch (paymentError) {
          await adminSupabase.from('advertisements').delete().eq('id', advertisement.id);
          return NextResponse.json(
            { error: paymentError.message || 'Failed to initialize payment' },
            { status: 500 }
          );
        }
      },
    });
  } catch (error) {
    console.error('Promotion create error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
