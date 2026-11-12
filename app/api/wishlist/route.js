import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';

/**
 * Returns the signed-in user's wishlist product ids.
 *
 * Used by the client-side wishlist store so public pages (home, marketplace)
 * can be cached statically and still show correct heart states.
 */
export async function GET() {
    try {
        const supabase = await createClient();
        const { data: { user } } = await supabase.auth.getUser();

        if (!user) {
            return NextResponse.json(
                { ids: [] },
                { headers: { 'Cache-Control': 'private, no-store' } }
            );
        }

        const { data, error } = await supabase
            .from('wishlist')
            .select('product_id')
            .eq('user_id', user.id);

        if (error) {
            console.error('Error fetching wishlist ids:', error);
            return NextResponse.json({ ids: [] }, { status: 500 });
        }

        return NextResponse.json(
            { ids: (data || []).map((row) => row.product_id) },
            { headers: { 'Cache-Control': 'private, no-store' } }
        );
    } catch (error) {
        console.error('Wishlist ids error:', error);
        return NextResponse.json({ ids: [] }, { status: 500 });
    }
}
