import { NextResponse } from 'next/server';
import { createReadReplicaClient } from '@/utils/supabase/public';
import { getOrSetSWR } from '@/lib/cache';

const PUBLIC_SETTING_KEYS = [
  'maintenance_mode',
  'marketplace_service_fee',
  'transaction_fee_percent',
  'transaction_fee_fixed',
  'min_withdrawal_amount',
  'min_deposit_amount',
  'withdrawal_fee_flat',
  'promo_daily_price',
  'promo_weekly_price',
  'promo_featured_price',
  'referral_reward_amount',
  'max_listing_price',
  'platform_support_email',
  'whatsapp_support_number',
];

export async function GET() {
  try {
    const payload = await getOrSetSWR(
      'settings:public:v1',
      async () => {
        const supabase = createReadReplicaClient();
        const { data, error } = await supabase
          .from('platform_settings')
          .select('key, value, category')
          .in('key', PUBLIC_SETTING_KEYS)
          .limit(50);

        if (error) {
          throw new Error(error.message);
        }

        const settings = {};
        for (const row of data || []) {
          settings[row.key] = row.value;
        }

        const maintenanceRaw = settings.maintenance_mode;
        const maintenanceMode = maintenanceRaw === true || maintenanceRaw === 'true';

        return {
          settings,
          maintenanceMode,
        };
      },
      { ttlSeconds: 300, staleSeconds: 600 }
    );

    return NextResponse.json(payload, {
      headers: {
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
      },
    });
  } catch (err) {
    console.error('[API /platform/settings] Error:', err?.message || err);
    return NextResponse.json(
      { settings: {}, maintenanceMode: false, error: 'Failed to load platform settings' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
