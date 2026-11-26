import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient, getAuthUserId } from '@/utils/supabase/server';
import { initializePayment } from '@/lib/paystack';
import { enforceRateLimit } from '@/lib/rateLimit';
import { withIdempotency } from '@/lib/idempotency';
import { isValidUuid } from '@/lib/pagination';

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

    const { planId, isApp } = body || {};
    if (!planId || !isValidUuid(planId)) {
      return NextResponse.json({ error: 'Valid Plan ID is required' }, { status: 400 });
    }

    const adminSupabase = createServiceRoleClient();

    return withIdempotency({
      request,
      adminSupabase,
      scope: 'subscriptions:create',
      userId,
      payload: { planId, isApp: Boolean(isApp) },
      handler: async () => {
        const { data: existingSub } = await adminSupabase
          .from('subscriptions')
          .select('id, status, end_date')
          .eq('user_id', userId)
          .in('status', ['Active', 'Pending'])
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (existingSub) {
          const isActuallyActive =
            existingSub.status === 'Active' && new Date(existingSub.end_date) > new Date();

          if (existingSub.status === 'Active' && !isActuallyActive) {
            await adminSupabase
              .from('subscriptions')
              .update({ status: 'Expired' })
              .eq('id', existingSub.id);
          } else {
            return NextResponse.json(
              {
                error:
                  existingSub.status === 'Active'
                    ? 'You already have an active subscription. Please wait for it to expire before renewing.'
                    : 'You have a pending subscription purchase. Please complete it or wait for it to expire.',
              },
              { status: 400 }
            );
          }
        }

        const { data: plan, error: planError } = await adminSupabase
          .from('subscription_plans')
          .select('*')
          .eq('id', planId)
          .maybeSingle();

        if (planError || !plan) {
          return NextResponse.json({ error: 'Plan not found' }, { status: 404 });
        }

        const startDate = new Date();
        const endDate = new Date();
        endDate.setMonth(endDate.getMonth() + Number(plan.duration_months || 1));

        const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || request.headers.get('origin') || 'https://www.kart.cx').replace(/\/+$/, '');
        const planPrice = parseFloat(plan.price || 0);

        if (planPrice <= 0) {
          const { data: freeSub, error: freeErr } = await adminSupabase
            .from('subscriptions')
            .insert({
              user_id: userId,
              plan_id: plan.id,
              status: 'Active',
              start_date: startDate.toISOString(),
              end_date: endDate.toISOString(),
              auto_renew: false,
              payment_reference: `free_plan_${crypto.randomUUID()}`,
            })
            .select()
            .single();

          if (freeErr) {
            return NextResponse.json({ error: 'Failed to activate free subscription' }, { status: 500 });
          }

          const redirectUrl = isApp
            ? `${baseUrl}/api/payment-redirect?path=checkout-success&subscriptionId=${freeSub.id}`
            : `${baseUrl}/subscriptions/success?subscriptionId=${freeSub.id}`;

          return NextResponse.json({
            success: true,
            redirectUrl,
            subscriptionId: freeSub.id,
            isFree: true,
          });
        }

        const { data: subscription, error: subError } = await adminSupabase
          .from('subscriptions')
          .insert({
            user_id: userId,
            plan_id: plan.id,
            status: 'Pending',
            start_date: startDate.toISOString(),
            end_date: endDate.toISOString(),
            auto_renew: false,
          })
          .select()
          .single();

        if (subError) {
          return NextResponse.json({ error: 'Failed to create subscription' }, { status: 500 });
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
          await adminSupabase.from('subscriptions').delete().eq('id', subscription.id);
          return NextResponse.json({ error: 'Account email is required' }, { status: 400 });
        }

        const reference = `sub_${subscription.id}_${crypto.randomBytes(4).toString('hex')}`;

        try {
          const paymentData = await initializePayment({
            amount: planPrice,
            email: customerEmail,
            reference,
            callback_url: isApp
              ? `${baseUrl}/api/payment-redirect?path=checkout-success&subscriptionId=${subscription.id}`
              : `${baseUrl}/subscriptions/success?subscriptionId=${subscription.id}`,
            metadata: {
              subscription_id: subscription.id,
              user_id: userId,
              plan_id: plan.id,
              type: 'subscription',
            },
          });

          const finalRef = paymentData?.data?.reference || reference;
          await adminSupabase
            .from('subscriptions')
            .update({ payment_reference: finalRef })
            .eq('id', subscription.id);

          if (!paymentData?.data || (!paymentData.data.authorization_url && !paymentData.data.access_code)) {
            await adminSupabase.from('subscriptions').delete().eq('id', subscription.id);
            return NextResponse.json({ error: 'Payment initialization failed.' }, { status: 500 });
          }

          return NextResponse.json({
            success: true,
            authorization_url: paymentData.data.authorization_url,
            access_code: paymentData.data.access_code,
            reference: finalRef,
            subscription_id: subscription.id,
            email: customerEmail,
            amount: plan.price,
            paystack_public_key: process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY || '',
          });
        } catch (paymentError) {
          await adminSupabase.from('subscriptions').delete().eq('id', subscription.id);
          return NextResponse.json(
            { error: paymentError.message || 'Failed to initialize payment' },
            { status: 500 }
          );
        }
      },
    });
  } catch (error) {
    console.error('[Subscription API] Unexpected error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
