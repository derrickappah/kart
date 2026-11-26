import { NextResponse } from 'next/server';
import { createClient, createServiceRoleClient } from '@/utils/supabase/server';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

export async function GET(request) {
  try {
    const supabase = await createClient(request);
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
    }

    const adminSupabase = createServiceRoleClient();
    const { data: profile, error: profileError } = await adminSupabase
      .from('profiles')
      .select('delivery_pin_hash')
      .eq('id', user.id)
      .single();

    if (profileError) {
      console.error('Error fetching profile for PIN status:', profileError);
      return NextResponse.json(
        { error: 'Failed to fetch user profile' },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json({
      hasPin: !!profile?.delivery_pin_hash
    }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error('Delivery PIN status error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch delivery PIN status' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
